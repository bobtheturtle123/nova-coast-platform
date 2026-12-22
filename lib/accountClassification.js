// Account classification + protection model for the Super Admin "Accounts"
// workspace.
//
// PURE functions only — no I/O — so this module is fully unit-testable and safe
// to import anywhere (server, build, or test without credentials). The I/O that
// actually archives / restores / purges a tenant lives in lib/tenantLifecycle.js
// and reuses the decision helpers here.
//
// Hard guarantees encoded here:
//   • Protection is ALWAYS computed from immutable signals (the fee-exempt
//     tenant-id allowlist + the owner-email allowlist). A stored flag can make
//     an account protected, but can NEVER make a protected account unprotected.
//   • Classification is advisory metadata (analytics + selection only). It NEVER
//     initiates deletion. Everything except protected accounts defaults to TEST.
//   • The purge-blocker rules are the single source of truth for "may this
//     tenant be permanently purged?" and fail closed.

import { isFeeExemptTenantId, isSuperAdminEmail, isUnlimitedTenant } from "@/lib/plans";

// ── Classifications ──────────────────────────────────────────────────────────
export const CLASSIFICATION = {
  PRODUCTION:   "production",   // a real paying customer
  INTERNAL:     "internal",     // our own / owner accounts (Nova Coast Media)
  TEST:         "test",         // legacy dev/test accounts
  DEMO:         "demo",         // sales / demo accounts
  UNCLASSIFIED: "unclassified", // not yet triaged
};
export const CLASSIFICATIONS = Object.values(CLASSIFICATION);
export const CLASSIFICATION_LABELS = {
  [CLASSIFICATION.PRODUCTION]:   "Production",
  [CLASSIFICATION.INTERNAL]:     "Internal",
  [CLASSIFICATION.TEST]:         "Test",
  [CLASSIFICATION.DEMO]:         "Demo",
  [CLASSIFICATION.UNCLASSIFIED]: "Unclassified",
};

// Classifications that are never counted as paying revenue.
const NON_PAYING_CLASSES = new Set([
  CLASSIFICATION.INTERNAL, CLASSIFICATION.TEST, CLASSIFICATION.DEMO,
]);

// ── Lifecycle states ───────────────────────────────────────────────────────────
export const ACCOUNT_STATE = {
  ACTIVE:    "active",
  SUSPENDED: "suspended",  // reversible: access cut, data retained
  ARCHIVED:  "archived",   // reversible within the recovery window; soft-deleted
};

// Recoverable soft-delete window. A purge is refused until an archived account
// has sat archived for at least this long (owner-confirmed requirement).
export const SOFT_DELETE_WINDOW_DAYS = 30;

export function normalizeClassification(v) {
  const s = String(v || "").toLowerCase();
  return CLASSIFICATIONS.includes(s) ? s : null;
}

// True for the production tenant and any owner/superadmin-owned tenant. Computed
// from immutable allowlists — can never be forged or self-granted by a tenant.
export function isProtected(tenant) {
  if (!tenant) return false;
  const id = tenant.id || tenant.tenantId || null;
  if (id && isFeeExemptTenantId(id)) return true;
  const email = tenant.email || tenant.ownerEmail || null;
  if (email && isSuperAdminEmail(email)) return true;
  return false;
}

// The default classification + flags for a tenant that has never been triaged.
// Protected accounts (Nova Coast Media / owner) seed as INTERNAL + complimentary;
// everything else seeds as TEST. Nothing here deletes or archives anything.
export function classifyDefault(tenant) {
  if (isProtected(tenant)) {
    return { classification: CLASSIFICATION.INTERNAL, complimentary: true, isProtected: true };
  }
  return { classification: CLASSIFICATION.TEST, complimentary: false, isProtected: false };
}

// Resolve the effective account metadata for a tenant: stored `account.*` merged
// over computed defaults. Protection is re-derived every time and can only be
// strengthened, never weakened, by stored data.
export function accountOf(tenant) {
  const stored = (tenant && tenant.account) || {};
  const def = classifyDefault(tenant);
  const computedProtected = isProtected(tenant);
  return {
    classification: normalizeClassification(stored.classification) || def.classification,
    // Computed protection wins; a stored `protected:false` cannot unprotect.
    protected: computedProtected || !!stored.protected,
    complimentary: stored.complimentary != null ? !!stored.complimentary : def.complimentary,
    state: Object.values(ACCOUNT_STATE).includes(stored.state) ? stored.state : ACCOUNT_STATE.ACTIVE,
    archivedAt: stored.archivedAt || null,
    suspendedAt: stored.suspendedAt || null,
    classifiedBy: stored.classifiedBy || null,
    classifiedAt: stored.classifiedAt || null,
    seeded: !!stored.classification, // whether a real classification was ever stored
  };
}

// A tenant whose subscription revenue counts toward "paying tenant" MRR.
// Excludes internal/test/demo, complimentary, unlimited, and anything not in an
// active subscription state (so trialing / past_due / canceled are excluded).
export function isPayingTenant(tenant) {
  if (!tenant) return false;
  const acct = accountOf(tenant);
  if (NON_PAYING_CLASSES.has(acct.classification)) return false;
  if (acct.complimentary) return false;
  if (isUnlimitedTenant(tenant)) return false;
  if (tenant.subscriptionStatus !== "active") return false;
  return true;
}

// Infrastructure cost always counts while the resources physically exist — even
// for test / archived / internal accounts. (Documents intent; cost aggregation
// already sums every tenant's bytes.)
export function countsForInfraCost(/* tenant */) {
  return true;
}

// Whether an archived account has sat archived long enough to be purged.
export function isPastSoftDeleteWindow(archivedAt, now = Date.now()) {
  if (!archivedAt) return false;
  const t = new Date(archivedAt).getTime();
  if (!isFinite(t)) return false;
  return now - t >= SOFT_DELETE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

// ── Purge gate (single source of truth) ────────────────────────────────────────
// Returns an array of blocker objects; an EMPTY array means a purge is allowed.
// ctx is a plain object assembled by the caller (lib/tenantLifecycle) from live
// reads, so this stays pure and testable.
//   ctx = {
//     isProtected, hasActiveSubscription, outstandingCents,
//     hasSharedResources, hasUnresolvedOwnership, state, archivedAt, now
//   }
export function purgeBlockers(ctx = {}) {
  const b = [];
  const now = ctx.now || Date.now();

  if (ctx.isProtected) {
    b.push({ code: "protected", message: "Protected account (production / owner) can never be purged." });
  }
  if (ctx.hasActiveSubscription) {
    b.push({ code: "active_subscription", message: "An active subscription must be canceled before purge." });
  }
  if ((ctx.outstandingCents || 0) > 0) {
    b.push({ code: "financial_obligation", message: "Outstanding or unresolved payments must be resolved before purge." });
  }
  if (ctx.hasSharedResources) {
    b.push({ code: "shared_resources", message: "Account shares resources with another tenant." });
  }
  if (ctx.hasUnresolvedOwnership) {
    b.push({ code: "unresolved_ownership", message: "Account ownership is unresolved." });
  }
  if (ctx.state !== ACCOUNT_STATE.ARCHIVED) {
    b.push({ code: "not_archived", message: "Account must be archived (soft-deleted) before it can be purged." });
  } else if (!isPastSoftDeleteWindow(ctx.archivedAt, now)) {
    b.push({ code: "within_recovery_window", message: `The ${SOFT_DELETE_WINDOW_DAYS}-day recovery window has not elapsed.` });
  }
  return b;
}

export function canPurge(ctx = {}) {
  return purgeBlockers(ctx).length === 0;
}
