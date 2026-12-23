// lib/legal/acceptance.js
// ─────────────────────────────────────────────────────────────────────────────
// Binding legal-document acceptance with immutable evidence.
//
// FLOW
//   1. Server issues a short-lived CHALLENGE bound to the tenant, the action
//      (registration | subscription | client | service | marketing), the subject
//      (user/email/booking), and the EXACT documents being accepted — each by
//      {slug, version, hash} from the versioned registry. The challenge is an
//      HMAC-signed token; the client cannot forge or mutate the binding.
//   2. Client accepts; server VERIFIES the challenge (signature, expiry, and
//      that the tenant/action/subject/doc-hashes still match) and only then
//      RECORDS an append-only evidence document.
//
// WHY BIND THE HASH: it proves which exact text the user agreed to. If a
// published document is ever altered, its hash changes, so old acceptances no
// longer match the new text — the alteration is detectable rather than silent.
//
// This module is import-safe: it never loads firebase-admin at module scope
// (that would throw without a service-account env), so the pure challenge/
// evidence functions are unit-testable. Firestore is loaded lazily only when an
// acceptance is actually written.
//
// No secrets in the frontend. The signing secret lives in LEGAL_CHALLENGE_SECRET
// (server env). With no secret configured, challenges cannot be issued (fail
// closed) — acceptance is never silently unauthenticated.
// ─────────────────────────────────────────────────────────────────────────────

import { createHmac, timingSafeEqual } from "node:crypto";

export const CONSENT_ACTIONS = Object.freeze([
  "registration",
  "subscription",
  "client",
  "service",
  "marketing",
]);

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes

function secret() {
  const s = process.env.LEGAL_CHALLENGE_SECRET;
  return s && String(s).trim().length >= 16 ? String(s) : null;
}

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Deterministic binding string for signing. Order-stable. */
function bindingPayload({ tenantId, action, subjectId, docs, issuedAt, expiresAt }) {
  const docPart = [...docs]
    .map((d) => `${d.slug}@${d.version}:${d.hash}`)
    .sort()
    .join("|");
  return [tenantId, action, subjectId, docPart, issuedAt, expiresAt].join("\n");
}

/**
 * Issue a signed acceptance challenge. Returns null if the action is invalid,
 * docs are malformed, or no signing secret is configured (fail closed).
 *
 * @returns {null | { token, challengeId, issuedAt, expiresAt, docs }}
 */
export function issueChallenge({ tenantId, action, subjectId, docs, now = Date.now(), ttlMs = DEFAULT_TTL_MS }) {
  const key = secret();
  if (!key) return null;
  if (!tenantId || !subjectId) return null;
  if (!CONSENT_ACTIONS.includes(action)) return null;
  if (!Array.isArray(docs) || docs.length === 0) return null;
  for (const d of docs) {
    if (!d || !d.slug || !Number.isInteger(d.version) || !/^[0-9a-f]{64}$/.test(d.hash || "")) return null;
  }
  const issuedAt = now;
  const expiresAt = now + ttlMs;
  const payload = bindingPayload({ tenantId, action, subjectId, docs, issuedAt, expiresAt });
  const sig = createHmac("sha256", key).update(payload).digest();
  const challengeId = createHmac("sha256", key).update(`id\n${payload}`).digest("hex").slice(0, 24);
  const token = `${b64url(JSON.stringify({ t: tenantId, a: action, s: subjectId, d: docs, i: issuedAt, e: expiresAt }))}.${b64url(sig)}`;
  return { token, challengeId, issuedAt, expiresAt, docs };
}

/**
 * Verify a challenge against the expected binding. Returns { ok, reason?, docs? }.
 * Constant-time signature comparison; checks expiry and that the binding the
 * client returns matches the server's expectation exactly.
 */
export function verifyChallenge(token, { tenantId, action, subjectId, now = Date.now() }) {
  const key = secret();
  if (!key) return { ok: false, reason: "no-secret" };
  if (typeof token !== "string" || !token.includes(".")) return { ok: false, reason: "malformed" };
  const [body, sigPart] = token.split(".");
  let claim;
  try {
    claim = JSON.parse(Buffer.from(body.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (claim.t !== tenantId || claim.a !== action || claim.s !== subjectId) {
    return { ok: false, reason: "binding-mismatch" };
  }
  if (!Array.isArray(claim.d) || claim.d.length === 0) return { ok: false, reason: "malformed" };
  if (typeof claim.e !== "number" || now > claim.e) return { ok: false, reason: "expired" };

  const payload = bindingPayload({
    tenantId: claim.t,
    action: claim.a,
    subjectId: claim.s,
    docs: claim.d,
    issuedAt: claim.i,
    expiresAt: claim.e,
  });
  const expected = createHmac("sha256", key).update(payload).digest();
  let provided;
  try {
    provided = Buffer.from(sigPart.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "bad-signature" };
  }
  return { ok: true, docs: claim.d };
}

/**
 * Build the immutable evidence record (pure). The caller supplies request
 * context; this never reads headers itself.
 */
export function buildEvidence({ tenantId, action, subjectId, docs, challengeId, ip, userAgent, method, acceptedAt }) {
  return {
    tenantId,
    action,
    subjectId,
    docs: docs.map((d) => ({ slug: d.slug, version: d.version, hash: d.hash })),
    challengeId: challengeId || null,
    ip: ip || null,
    userAgent: typeof userAgent === "string" ? userAgent.slice(0, 400) : null,
    method: method || "checkbox",
    acceptedAt: acceptedAt instanceof Date ? acceptedAt : new Date(acceptedAt || Date.now()),
    immutable: true,
  };
}

/**
 * Append-only write of an acceptance record. Firestore is loaded lazily so this
 * module stays import-safe. `db` is injectable for tests. The evidence lives at
 * tenants/{tenantId}/legalAcceptances/{autoId} and is NEVER updated or deleted.
 *
 * Verifies the challenge first; refuses to record on any mismatch (fail closed).
 */
export async function recordAcceptance({ token, tenantId, action, subjectId, ip, userAgent, method, now = Date.now(), db } = {}) {
  const verdict = verifyChallenge(token, { tenantId, action, subjectId, now });
  if (!verdict.ok) return { ok: false, reason: verdict.reason };

  let database = db;
  if (!database) {
    const mod = await import("@/lib/firebase-admin");
    database = mod.adminDb;
  }

  const evidence = buildEvidence({
    tenantId,
    action,
    subjectId,
    docs: verdict.docs,
    ip,
    userAgent,
    method,
    acceptedAt: new Date(now),
  });

  const col = database.collection("tenants").doc(tenantId).collection("legalAcceptances");
  const ref = await col.add(evidence);
  return { ok: true, id: ref.id, evidence };
}
