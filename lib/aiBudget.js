/**
 * Server-side AI usage + spending protection (Workstream 3).
 *
 * This is an ADDITIONAL layer on top of the existing hourly/IP rate limits
 * (lib/rateLimit.js) — it does not replace them. It enforces, per calendar
 * month and per tenant/bucket, whichever of two limits is reached FIRST:
 *   • a request count, and
 *   • an estimated provider-dollar spend.
 * It also enforces a single GLOBAL monthly provider-dollar budget across the
 * whole platform (prelaunch safety ceiling, default $25).
 *
 * Cost is reserved ATOMICALLY (Firestore transaction) BEFORE a call so
 * concurrent requests cannot collectively blow past a cap, then RECONCILED to
 * the provider-reported actual usage after the call (releasing the difference).
 *
 * All AI features that funnel through lib/ai.js callAI() are optional
 * (captions, chat, pricing import). Per spec this layer FAILS CLOSED for them:
 * if a budget check errors, the AI call is blocked with a friendly message —
 * core (non-AI) functionality is never touched by this file.
 *
 * Every limit / price / cap below is overridable by an environment variable so
 * operators can tune without a code change.
 */

import { adminDb } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { getEffectivePlan } from "@/lib/plans";

// ─────────────────────────────────────────────────────────────────────────────
// Config (env-overridable)
// ─────────────────────────────────────────────────────────────────────────────

function envInt(name, fallback) {
  const v = process.env[name];
  if (v == null || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function envFloat(name, fallback) {
  const v = process.env[name];
  if (v == null || v === "") return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

// Per-plan / per-bucket monthly limits. Enforced: whichever (requests OR $) is
// hit first. costUsd is converted to integer cents for storage/compare.
export function getAiLimits(bucket) {
  const table = {
    solo:   { requests: envInt("AI_LIMIT_SOLO_REQ", 50),   costUsd: envFloat("AI_LIMIT_SOLO_USD", 1) },
    studio: { requests: envInt("AI_LIMIT_STUDIO_REQ", 150), costUsd: envFloat("AI_LIMIT_STUDIO_USD", 3) },
    pro:    { requests: envInt("AI_LIMIT_PRO_REQ", 300),   costUsd: envFloat("AI_LIMIT_PRO_USD", 5) },
    scale:  { requests: envInt("AI_LIMIT_SCALE_REQ", 600), costUsd: envFloat("AI_LIMIT_SCALE_USD", 10) },
    // Conservative buckets for non-paying / internal contexts.
    free:   { requests: envInt("AI_LIMIT_FREE_REQ", 20),   costUsd: envFloat("AI_LIMIT_FREE_USD", 0.25) },
    trial:  { requests: envInt("AI_LIMIT_TRIAL_REQ", 40),  costUsd: envFloat("AI_LIMIT_TRIAL_USD", 0.5) },
    // Internal / complimentary (e.g. the platform-owner tenant on the lifetime
    // "unlimited" plan). Generous enough not to interrupt the real tenant's
    // optional AI, but still bounded and still under the global ceiling.
    internal:      { requests: envInt("AI_LIMIT_INTERNAL_REQ", 2000), costUsd: envFloat("AI_LIMIT_INTERNAL_USD", 20) },
    complimentary: { requests: envInt("AI_LIMIT_INTERNAL_REQ", 2000), costUsd: envFloat("AI_LIMIT_INTERNAL_USD", 20) },
  };
  const row = table[bucket] || table.free; // unknown → most conservative
  return { requests: row.requests, costCents: Math.round(row.costUsd * 100) };
}

// Global platform-wide monthly provider-spend ceiling (prelaunch default $25).
export function getGlobalBudgetCents() {
  return Math.round(envFloat("PLATFORM_AI_MONTHLY_BUDGET_USD", 25) * 100);
}

// Per-request token caps.
export function getTokenCaps() {
  return {
    maxInputTokens:  envInt("AI_MAX_INPUT_TOKENS", 8000),
    maxOutputTokens: envInt("AI_MAX_OUTPUT_TOKENS", 2000),
  };
}

// Model pricing in USD per 1,000,000 tokens (configurable). Defaults are set
// deliberately a little ABOVE real list price so reservations never under-count.
export function getModelPricing(model) {
  const table = {
    "deepseek-chat": {
      inPerM:  envFloat("AI_PRICE_DEEPSEEK_IN",  0.60),
      outPerM: envFloat("AI_PRICE_DEEPSEEK_OUT", 1.70),
    },
    "gpt-4o-mini": {
      inPerM:  envFloat("AI_PRICE_GPT4OMINI_IN",  0.20),
      outPerM: envFloat("AI_PRICE_GPT4OMINI_OUT", 0.80),
    },
  };
  // Unknown model → most expensive known defaults, so we over-reserve not under.
  return table[model] || { inPerM: 1.0, outPerM: 2.0 };
}

// ─────────────────────────────────────────────────────────────────────────────
// Friendly messaging + typed error
// ─────────────────────────────────────────────────────────────────────────────

export const AI_LIMIT_MESSAGE =
  "AI features have reached this month's usage limit. Everything else keeps working normally — AI will be available again next month, or reach out to contact@kyoriaos.com if you need more.";

export class AiBudgetError extends Error {
  constructor(message, { reason } = {}) {
    super(message || AI_LIMIT_MESSAGE);
    this.name = "AiBudgetError";
    this.code = "AI_BUDGET";
    this.reason = reason || "limit_reached";
    this.userMessage = AI_LIMIT_MESSAGE;
  }
}

export function isAiBudgetError(err) {
  return !!err && (err.code === "AI_BUDGET" || err.name === "AiBudgetError");
}

// ─────────────────────────────────────────────────────────────────────────────
// Estimation helpers
// ─────────────────────────────────────────────────────────────────────────────

// Approximate token count from characters (4 chars ≈ 1 token — same heuristic
// the existing usage tracker in lib/ai.js uses).
export function estimateTokens(text) {
  return Math.ceil((String(text || "").length) / 4);
}

export function estimateInputTokens(messages, system) {
  let chars = system ? String(system).length : 0;
  for (const m of messages || []) chars += String(m?.content || "").length;
  return Math.ceil(chars / 4);
}

// Cost in cents for a given token split on a given model (rounded UP).
export function estimateCostCents({ inputTokens, outputTokens, model }) {
  const p = getModelPricing(model);
  const dollars = (inputTokens / 1e6) * p.inPerM + (outputTokens / 1e6) * p.outPerM;
  return Math.ceil(dollars * 100);
}

// Worst-case reservation across every model that could serve this request
// (primary + fallback), so a fallback can never exceed what we reserved.
export function estimateMaxReserveCents({ inputTokens, outputTokens, models }) {
  const list = models && models.length ? models : ["deepseek-chat", "gpt-4o-mini"];
  let max = 0;
  for (const model of list) {
    const c = estimateCostCents({ inputTokens, outputTokens, model });
    if (c > max) max = c;
  }
  // Floor of 1 cent so every request reserves something measurable.
  return Math.max(1, max);
}

// ─────────────────────────────────────────────────────────────────────────────
// Bucket resolution
// ─────────────────────────────────────────────────────────────────────────────

const PAID_BUCKETS = ["solo", "studio", "pro", "scale"];

export async function resolveBucket(ctx) {
  if (ctx?.bucket) return ctx.bucket;
  let plan = ctx?.plan || null;
  if (!plan && ctx?.tenantId && ctx.tenantId !== "anon") {
    try {
      const tenant = await getTenantById(ctx.tenantId);
      plan = tenant ? getEffectivePlan(tenant) : null;
    } catch {
      plan = null; // fall through to conservative default below
    }
  }
  if (plan === "unlimited") return "internal";
  if (PAID_BUCKETS.includes(plan)) return plan;
  return "free"; // unknown / anonymous → most conservative
}

function currentWindow() {
  // Calendar month, UTC. Overridable to a fixed value for tests.
  const override = process.env.AI_BUDGET_WINDOW;
  if (override) return override;
  const d = new Date();
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Atomic reserve / reconcile / release
// ─────────────────────────────────────────────────────────────────────────────

function tenantUsageRef(tenantId, win) {
  return adminDb
    .collection("tenants").doc(String(tenantId || "anon"))
    .collection("aiUsage").doc(win);
}
function globalBudgetRef(win) {
  return adminDb.collection("platform").doc(`aiBudget-${win}`);
}

/**
 * Atomically check the tenant request/cost limit AND the global budget, and if
 * both allow, reserve one request + `reserveCents`.
 *
 * @returns {Promise<{ok:boolean, reason?:string, reservation?:object}>}
 *          reservation = { tenantRef, globalRef, win, reserveCents, requests }
 *
 * Fails CLOSED: any Firestore/transaction error resolves to { ok:false }.
 */
export async function reserveAiBudget(ctx, reserveCents) {
  const win = currentWindow();
  const tenantId = ctx?.tenantId || "anon";
  const bucket = await resolveBucket(ctx);
  const limits = getAiLimits(bucket);
  const globalCap = getGlobalBudgetCents();
  const tRef = tenantUsageRef(tenantId, win);
  const gRef = globalBudgetRef(win);
  const cents = Math.max(1, Math.round(reserveCents || 1));

  try {
    const result = await adminDb.runTransaction(async (tx) => {
      const [tDoc, gDoc] = await Promise.all([tx.get(tRef), tx.get(gRef)]);
      const t = tDoc.exists ? tDoc.data() : {};
      const g = gDoc.exists ? gDoc.data() : {};

      const tReq = Number(t.requests) || 0;
      const tCost = Number(t.reservedCents) || 0;
      const gCost = Number(g.reservedCents) || 0;

      // Per-tenant: whichever limit is reached first.
      if (tReq + 1 > limits.requests) return { ok: false, reason: "tenant_requests" };
      if (tCost + cents > limits.costCents) return { ok: false, reason: "tenant_cost" };
      // Global platform ceiling.
      if (gCost + cents > globalCap) return { ok: false, reason: "global_budget" };

      tx.set(tRef, {
        bucket,
        requests: tReq + 1,
        reservedCents: tCost + cents,
        updatedAt: new Date(),
      }, { merge: true });
      tx.set(gRef, {
        reservedCents: gCost + cents,
        updatedAt: new Date(),
      }, { merge: true });

      return { ok: true };
    });

    if (!result.ok) return { ok: false, reason: result.reason };
    return {
      ok: true,
      reservation: { tenantRef: tRef, globalRef: gRef, win, reserveCents: cents, bucket },
    };
  } catch (err) {
    // FAIL CLOSED for optional AI.
    console.error("[aiBudget] reserve failed (failing closed):", err?.message || err);
    return { ok: false, reason: "error" };
  }
}

/**
 * Replace the reserved estimate with the actual provider cost. Best-effort:
 * never throws (an AI response already succeeded — don't fail the request on a
 * bookkeeping write). Records actualCents and releases the over-reservation.
 */
export async function reconcileAiBudget(reservation, actualCents) {
  if (!reservation) return;
  const actual = Math.max(0, Math.round(actualCents || 0));
  const delta = actual - reservation.reserveCents; // usually negative (release)
  try {
    const { FieldValue } = await import("firebase-admin/firestore");
    await Promise.all([
      reservation.tenantRef.set({
        reservedCents: FieldValue.increment(delta),
        actualCents: FieldValue.increment(actual),
        updatedAt: new Date(),
      }, { merge: true }),
      reservation.globalRef.set({
        reservedCents: FieldValue.increment(delta),
        actualCents: FieldValue.increment(actual),
        updatedAt: new Date(),
      }, { merge: true }),
    ]);
  } catch (err) {
    console.warn("[aiBudget] reconcile failed (non-fatal):", err?.message || err);
  }
}

/**
 * Release a reservation entirely — the AI call ultimately failed, so it should
 * not count against the request OR cost limit. Best-effort, never throws.
 */
export async function releaseAiBudget(reservation) {
  if (!reservation) return;
  try {
    const { FieldValue } = await import("firebase-admin/firestore");
    await Promise.all([
      reservation.tenantRef.set({
        requests: FieldValue.increment(-1),
        reservedCents: FieldValue.increment(-reservation.reserveCents),
        updatedAt: new Date(),
      }, { merge: true }),
      reservation.globalRef.set({
        reservedCents: FieldValue.increment(-reservation.reserveCents),
        updatedAt: new Date(),
      }, { merge: true }),
    ]);
  } catch (err) {
    console.warn("[aiBudget] release failed (non-fatal):", err?.message || err);
  }
}
