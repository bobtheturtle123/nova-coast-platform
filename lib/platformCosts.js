// Operating-cost model for the Super Admin portal.
//
// Design principles (owner's requirement):
//  - Clearly distinguish MEASURED, ESTIMATED, MANUAL and UNAVAILABLE costs.
//  - NEVER treat an unknown expense as $0 — an unconfigured rate yields
//    basis:"unavailable", not a zero that silently understates cost.
//  - Support real measured usage (storage bytes, usage counters) AND
//    owner-configurable manual rates / fixed monthly costs per provider.
//
// Config lives in Firestore at collection `_platformConfig`, doc `costs`.
// Nothing here charges or mutates tenant data.

import { adminDb } from "@/lib/firebase-admin";
import { R2_STORAGE_USD_PER_GB_MONTH, GB, monthlyStorageCostUsd } from "@/lib/storage";

export const COST_CONFIG_COLLECTION = "_platformConfig";
export const COST_CONFIG_ID = "costs";

// Provider catalogue. `measured:true` means the platform has an exact usage
// signal for it (storage bytes). Others are usage-counter based (estimated) or
// fixed monthly (manual). `defaultPerUnit:null` => owner must configure it;
// until then the line is "unavailable", never $0.
export const PROVIDER_DEFS = {
  r2:     { key: "r2",     label: "Cloudflare R2 — storage", unit: "GB-month",  measured: true,  usageField: "storageGb",    defaultPerUnit: R2_STORAGE_USD_PER_GB_MONTH },
  resend: { key: "resend", label: "Resend — email",          unit: "email",     measured: false, usageField: "emailsSent",   defaultPerUnit: null },
  twilio: { key: "twilio", label: "Twilio — SMS",            unit: "segment",   measured: false, usageField: "smsSent",      defaultPerUnit: null },
  ai:     { key: "ai",     label: "AI — LLM tokens",         unit: "1K tokens", measured: false, usageField: "aiThousandTokens", defaultPerUnit: null },
  stripe: { key: "stripe", label: "Stripe — processing",     unit: "transaction", measured: false, usageField: "txnCount",   defaultPerUnit: null },
  vercel: { key: "vercel", label: "Vercel — hosting",        unit: "month",     measured: false, usageField: null,           defaultPerUnit: null, fixedOnly: true },
};

export const BASIS = { MEASURED: "measured", ESTIMATED: "estimated", MANUAL: "manual", UNAVAILABLE: "unavailable" };

// A fresh default config — every provider present, rates null unless known.
export function defaultCostConfig() {
  const providers = {};
  for (const def of Object.values(PROVIDER_DEFS)) {
    providers[def.key] = {
      monthlyFixed: null,                 // owner-set fixed monthly cost
      perUnit:      def.defaultPerUnit,   // owner-set per-unit rate (R2 pre-filled)
    };
  }
  return { providers, manual: [], updatedAt: null, updatedBy: null };
}

// Load + merge over defaults so new providers always appear.
export async function getCostConfig() {
  const base = defaultCostConfig();
  try {
    const snap = await adminDb.collection(COST_CONFIG_COLLECTION).doc(COST_CONFIG_ID).get();
    if (!snap.exists) return base;
    const d = snap.data() || {};
    const providers = { ...base.providers };
    for (const key of Object.keys(base.providers)) {
      providers[key] = { ...base.providers[key], ...(d.providers?.[key] || {}) };
    }
    return {
      providers,
      manual: Array.isArray(d.manual) ? d.manual : [],
      updatedAt: d.updatedAt?.toDate?.()?.toISOString?.() ?? d.updatedAt ?? null,
      updatedBy: d.updatedBy ?? null,
    };
  } catch {
    return base;
  }
}

// Persist a full config (caller supplies the merged object). Returns nothing.
export async function saveCostConfig(config, actorEmail) {
  const clean = {
    providers: {},
    manual: (Array.isArray(config.manual) ? config.manual : []).slice(0, 50).map((m, i) => ({
      id:    String(m.id || `m${i}`),
      label: String(m.label || "Manual cost").slice(0, 120),
      monthlyAmount: numOrNull(m.monthlyAmount),
      note:  String(m.note || "").slice(0, 300),
    })),
    updatedAt: new Date(),
    updatedBy: actorEmail || null,
  };
  for (const key of Object.keys(PROVIDER_DEFS)) {
    const p = config.providers?.[key] || {};
    clean.providers[key] = { monthlyFixed: numOrNull(p.monthlyFixed), perUnit: numOrNull(p.perUnit) };
  }
  await adminDb.collection(COST_CONFIG_COLLECTION).doc(COST_CONFIG_ID).set(clean, { merge: false });
  return clean;
}

function numOrNull(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

// Compute operating cost lines for a window.
//  usage         = { emailsSent, smsSent, aiTokensEst, txnCount } summed over range
//  storageBytes  = current platform-wide stored bytes (point-in-time)
//  monthsInRange = number of calendar months the range spans (for fixed costs)
//  usageMeasured = whether usage counters exactly cover the range (whole months)
// Returns { lines, totalKnownUsd, hasUnavailable, byBasis }.
export function computeCosts({ config, usage = {}, storageBytes = 0, monthsInRange = 1, usageMeasured = true }) {
  const months = Math.max(1, monthsInRange);
  const units = {
    storageGb:        (storageBytes || 0) / GB,
    emailsSent:       usage.emailsSent || 0,
    smsSent:          usage.smsSent || 0,
    aiThousandTokens: (usage.aiTokensEst || 0) / 1000,
    txnCount:         usage.txnCount || 0,
  };

  const lines = [];
  for (const def of Object.values(PROVIDER_DEFS)) {
    const cfg = config.providers?.[def.key] || {};
    const fixed = numOrNull(cfg.monthlyFixed);
    const perUnit = numOrNull(cfg.perUnit);
    const unitCount = def.usageField ? (units[def.usageField] || 0) : 0;

    let fixedPart = fixed != null ? fixed * months : null;
    let usagePart = null;
    let usageBasis = null;
    let projected = false;   // true when the amount is a run-rate projection, not an incurred historical cost
    let note = null;

    if (!def.fixedOnly && def.usageField) {
      if (perUnit != null) {
        usagePart = perUnit * unitCount;
        // R2 storage is a POINT-IN-TIME measurement of bytes stored right now.
        // Cost over N months = current monthly storage cost × months. That is a
        // PROJECTION of today's footprint held steady, NOT a historical bill —
        // we don't retain per-month byte snapshots, so we must not present this
        // as money already spent.
        if (def.measured) {
          // Bytes are an EXACT measured signal, so basis stays MEASURED — but the
          // bytes are point-in-time (we keep no per-month snapshots), so the dollar
          // amount is a run-rate projection of today's footprint, NOT money billed.
          // `projected` + `note` carry that caveat; it must never read as historical.
          usagePart = monthlyStorageCostUsd(storageBytes) * months;
          projected = true;
          usageBasis = BASIS.MEASURED;
          note = months === 1
            ? "Run-rate: current stored bytes at the storage rate for one month — a projection of today's footprint, not an incurred charge."
            : `Run-rate projection: current stored bytes × ${months} months. Assumes today's footprint held steady; not a record of historical storage billed.`;
        } else {
          usageBasis = BASIS.ESTIMATED; // counter×rate is always an estimate
        }
      } else {
        usageBasis = BASIS.UNAVAILABLE; // rate not configured — do NOT assume $0
      }
    }

    const parts = [];
    if (fixedPart != null) parts.push({ amount: fixedPart, basis: BASIS.MANUAL });
    if (usagePart != null) parts.push({ amount: usagePart, basis: usageBasis });

    let basis, amount;
    if (parts.length === 0) {
      // nothing fixed, and either no usage field or rate unavailable
      basis = (usageBasis === BASIS.UNAVAILABLE || (def.fixedOnly && fixed == null)) ? BASIS.UNAVAILABLE : BASIS.UNAVAILABLE;
      amount = null;
    } else {
      amount = parts.reduce((s, p) => s + p.amount, 0);
      // worst-confidence basis wins for the combined line
      basis = parts.some((p) => p.basis === BASIS.ESTIMATED) ? BASIS.ESTIMATED
            : parts.every((p) => p.basis === BASIS.MEASURED) ? BASIS.MEASURED
            : BASIS.MANUAL;
    }

    lines.push({
      provider: def.key,
      label: def.label,
      unit: def.unit,
      units: def.usageField ? round2(unitCount) : null,
      perUnit,
      monthlyFixed: fixed,
      months,
      amount: amount == null ? null : round2(amount),
      basis,
      unavailable: amount == null,
      projected,
      note,
    });
  }

  // Manual line items (owner-defined fixed monthly costs).
  for (const m of config.manual || []) {
    const amt = numOrNull(m.monthlyAmount);
    lines.push({
      provider: "manual",
      label: m.label || "Manual cost",
      unit: "month",
      units: null,
      perUnit: null,
      monthlyFixed: amt,
      months,
      amount: amt == null ? null : round2(amt * months),
      basis: amt == null ? BASIS.UNAVAILABLE : BASIS.MANUAL,
      unavailable: amt == null,
      note: m.note || "",
    });
  }

  const totalKnownUsd = round2(lines.reduce((s, l) => s + (l.amount || 0), 0));
  const hasUnavailable = lines.some((l) => l.unavailable);
  const byBasis = { measured: 0, estimated: 0, manual: 0 };
  for (const l of lines) if (l.amount != null && byBasis[l.basis] != null) byBasis[l.basis] = round2(byBasis[l.basis] + l.amount);

  return { lines, totalKnownUsd, hasUnavailable, byBasis };
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
