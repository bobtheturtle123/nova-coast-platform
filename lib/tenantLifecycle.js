// Tenant lifecycle: classification writes + reversible archive / suspend /
// restore + the GATED permanent-purge path (dry-run → assert → execute).
//
// SAFETY MODEL (enforced server-side, never UI-only):
//   • Protected accounts (production tenant + owner/superadmin-owned) can never
//     be archived, suspended, or purged. Protection is recomputed every call
//     from immutable allowlists (lib/accountClassification.isProtected).
//   • Classification NEVER initiates deletion — it writes only `account.*`.
//   • Archive is a 30-day recoverable soft-delete. Restore reverses it.
//   • purgeTenant() refuses unless EVERY purgeBlocker is clear AND the caller
//     passes a matching typed confirmation. It is the only destructive executor,
//     and it preserves financial / Stripe / audit records before deleting.
//
// The decision logic lives in lib/accountClassification (pure, unit-tested);
// this module is the I/O layer that assembles live context and applies writes.

import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import {
  ACCOUNT_STATE,
  accountOf,
  isProtected,
  normalizeClassification,
  purgeBlockers,
  SOFT_DELETE_WINDOW_DAYS,
} from "@/lib/accountClassification";
import { scanTenantR2, deleteTenantR2Objects, r2Configured, tenantR2Prefixes } from "@/lib/r2";
import { logAdminAction } from "@/lib/auditLog";

const TENANTS = "tenants";
// Financial / Stripe records are copied here before a purge so money history
// and audit trails survive even though the tenant subtree is removed.
const PURGE_ARCHIVE = "_purgedTenantArchive";
// Bound the work any single dry-run / purge preview will do.
const MAX_MEMBERS_SCAN = 200;
const MAX_BOOKINGS_SCAN = 5000;

function tenantRef(tenantId) {
  return adminDb.collection(TENANTS).doc(tenantId);
}

async function getTenantRaw(tenantId) {
  const snap = await tenantRef(tenantId).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...snap.data() };
}

// ── Classification (metadata only — never deletes) ──────────────────────────────
export async function classifyTenant(tenantId, { classification, complimentary } = {}, actor = null, req = null) {
  const tenant = await getTenantRaw(tenantId);
  if (!tenant) return { ok: false, error: "Tenant not found" };

  const cls = normalizeClassification(classification);
  if (classification != null && !cls) return { ok: false, error: "Invalid classification" };

  const patch = {};
  if (cls) patch["account.classification"] = cls;
  if (complimentary != null) patch["account.complimentary"] = !!complimentary;
  patch["account.classifiedBy"] = actor?.email || actor?.uid || "system";
  patch["account.classifiedAt"] = new Date().toISOString();

  await tenantRef(tenantId).set(unflatten(patch), { merge: true });
  await logAdminAction({ action: "account.classify", actor, target: { tenantId }, details: { classification: cls, complimentary }, req });
  return { ok: true, account: accountOf({ ...tenant, account: { ...(tenant.account || {}), classification: cls || tenant.account?.classification, complimentary } }) };
}

// ── Reversible state changes ────────────────────────────────────────────────────
async function setState(tenantId, state, actor, req, extra = {}) {
  const tenant = await getTenantRaw(tenantId);
  if (!tenant) return { ok: false, error: "Tenant not found" };
  if (isProtected(tenant)) {
    return { ok: false, error: "Protected account — state cannot be changed." };
  }
  const now = new Date().toISOString();
  const account = { state, ...extra };
  if (state === ACCOUNT_STATE.ARCHIVED) account.archivedAt = now;
  if (state === ACCOUNT_STATE.SUSPENDED) account.suspendedAt = now;
  if (state === ACCOUNT_STATE.ACTIVE) { account.archivedAt = null; account.suspendedAt = null; }
  await tenantRef(tenantId).set({ account }, { merge: true });
  await logAdminAction({ action: `account.${state}`, actor, target: { tenantId }, details: { state }, req });
  return { ok: true, account: accountOf({ ...tenant, account: { ...(tenant.account || {}), ...account } }) };
}

export const archiveTenant   = (tenantId, actor, req) => setState(tenantId, ACCOUNT_STATE.ARCHIVED, actor, req);
export const suspendTenant   = (tenantId, actor, req) => setState(tenantId, ACCOUNT_STATE.SUSPENDED, actor, req);
export const restoreTenant   = (tenantId, actor, req) => setState(tenantId, ACCOUNT_STATE.ACTIVE, actor, req);

// ── Shared-user detection ────────────────────────────────────────────────────────
// A team member (by uid or email) is "shared" when they also belong to a
// DIFFERENT tenant — purge must never delete such an Auth user. Returns the set
// of member identities that are safe to delete (tenant-exclusive) and those that
// are shared, plus whether ANY shared resource exists.
async function analyzeUsers(tenantId) {
  const teamSnap = await tenantRef(tenantId).collection("team").limit(MAX_MEMBERS_SCAN).get();
  const members = teamSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

  const exclusive = [];
  const shared = [];
  for (const m of members) {
    const uid = m.uid || null;
    const email = (m.email || "").toLowerCase() || null;
    let isShared = false;

    // Does this member's uid appear on another tenant's team?
    if (uid) {
      const cg = await adminDb.collectionGroup("team").where("uid", "==", uid).limit(10).get();
      isShared = cg.docs.some((d) => d.ref.parent.parent?.id && d.ref.parent.parent.id !== tenantId);
    }
    // Does this member own a different tenant?
    if (!isShared && uid) {
      const ownsOther = await adminDb.collection("tenants").where("ownerUid", "==", uid).limit(5).get();
      isShared = ownsOther.docs.some((d) => d.id !== tenantId);
    }
    (isShared ? shared : exclusive).push({ uid, email, id: m.id });
  }

  return {
    memberCount: members.length,
    truncated: members.length >= MAX_MEMBERS_SCAN,
    exclusive,
    shared,
    hasSharedResources: shared.length > 0,
  };
}

// Best-effort outstanding balance across a tenant's bookings (in cents). Reads a
// bounded set and sums any recognizable "amount still owed" field. Used only as a
// purge blocker signal — the authoritative money figures come from Stripe.
async function outstandingCentsFor(tenantId) {
  let total = 0, scanned = 0;
  try {
    const snap = await tenantRef(tenantId).collection("bookings").limit(MAX_BOOKINGS_SCAN).get();
    scanned = snap.size;
    for (const d of snap.docs) {
      const b = d.data() || {};
      const owed =
        num(b.balanceDueCents) ||
        num(b.outstandingCents) ||
        (num(b.balanceDue) ? Math.round(num(b.balanceDue) * 100) : 0) ||
        (b.paymentStatus && b.paymentStatus !== "paid" && num(b.totalCents) && !num(b.amountPaidCents)
          ? num(b.totalCents) - num(b.amountPaidCents) : 0);
      if (owed > 0) total += owed;
    }
  } catch { /* best effort */ }
  return { outstandingCents: total, bookingsScanned: scanned };
}

function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }

// ── Purge dry-run (READ-ONLY) ───────────────────────────────────────────────────
// Assembles everything a purge would affect + the blocker list. Writes nothing.
export async function computePurgeDryRun(tenantId) {
  const tenant = await getTenantRaw(tenantId);
  if (!tenant) return { ok: false, error: "Tenant not found" };

  const acct = accountOf(tenant);
  const protectedFlag = isProtected(tenant);

  // Storage: prefer a live R2 scan (accurate); fall back to the running counter.
  let storage = { bytes: Math.max(0, tenant.storage?.totalBytes || 0), source: "counter", r2Available: false };
  if (r2Configured()) {
    try {
      const r2 = await scanTenantR2(tenantId);
      storage = { bytes: r2.totalBytes, objectCount: r2.objectCount, byPrefix: r2.byPrefix, source: "r2-scan", r2Available: true };
    } catch { /* keep counter fallback */ }
  }

  // Bookings count (cheap aggregation).
  let bookingsCount = null;
  try { bookingsCount = (await tenantRef(tenantId).collection("bookings").count().get()).data().count; } catch {}

  const users = await analyzeUsers(tenantId);
  const { outstandingCents, bookingsScanned } = await outstandingCentsFor(tenantId);

  const hasActiveSubscription = tenant.subscriptionStatus === "active" || !!tenant.stripeSubscriptionId;
  const hasUnresolvedOwnership = !tenant.ownerUid;

  const { GB } = await import("@/lib/storage");
  const { R2_STORAGE_USD_PER_GB_MONTH } = await import("@/lib/storage");
  const estMonthlySavingsUsd = (storage.bytes / GB) * R2_STORAGE_USD_PER_GB_MONTH;

  const blockers = purgeBlockers({
    isProtected: protectedFlag,
    hasActiveSubscription,
    outstandingCents,
    hasSharedResources: users.hasSharedResources,
    hasUnresolvedOwnership,
    state: acct.state,
    archivedAt: acct.archivedAt,
    now: Date.now(),
  });

  return {
    ok: true,
    tenantId,
    businessName: tenant.businessName || null,
    email: tenant.email || null,
    classification: acct.classification,
    protected: protectedFlag,
    state: acct.state,
    archivedAt: acct.archivedAt,
    softDeleteWindowDays: SOFT_DELETE_WINDOW_DAYS,
    storage,
    bookingsCount,
    bookingsScanned,
    users: { total: users.memberCount, exclusive: users.exclusive.length, shared: users.shared.length, truncated: users.truncated },
    outstandingCents,
    hasActiveSubscription,
    estMonthlySavingsUsd: Math.round(estMonthlySavingsUsd * 100) / 100,
    r2Prefixes: tenantR2Prefixes(tenantId),
    blockers,
    canPurge: blockers.length === 0,
  };
}

// Throw unless the dry-run shows a clear path. Used right before executing.
export function assertPurgeAllowed(dryRun) {
  if (!dryRun?.ok) throw new Error(dryRun?.error || "Dry-run failed");
  if (dryRun.blockers?.length) {
    const codes = dryRun.blockers.map((b) => b.code).join(", ");
    const err = new Error(`Purge blocked: ${codes}`);
    err.blockers = dryRun.blockers;
    throw err;
  }
}

// The exact string the caller must type to confirm a purge.
export function purgeConfirmationPhrase(tenant) {
  return `DELETE ${tenant?.businessName || tenant?.id || "ACCOUNT"}`;
}

// ── Purge executor (GATED) ────────────────────────────────────────────────────────
// This performs irreversible deletion. It must only be reached after the route
// has verified: owner + reserved DESTRUCTIVE cap + FRESH 2FA + typed confirmation.
// It re-validates every blocker here (defense in depth), preserves financial /
// Stripe records to _purgedTenantArchive, then removes the Firestore subtree,
// the R2 objects, tenant-EXCLUSIVE Auth users, and the owner guard.
export async function purgeTenant({ tenantId, actor = null, req = null, confirmation = "", dryRun = null }) {
  const tenant = await getTenantRaw(tenantId);
  if (!tenant) return { ok: false, error: "Tenant not found" };

  const expected = purgeConfirmationPhrase(tenant);
  if (String(confirmation).trim() !== expected) {
    return { ok: false, error: `Confirmation text must exactly match: ${expected}` };
  }

  const dr = dryRun && dryRun.tenantId === tenantId ? dryRun : await computePurgeDryRun(tenantId);
  try { assertPurgeAllowed(dr); }
  catch (e) { return { ok: false, error: e.message, blockers: e.blockers || [] }; }

  // 1) Preserve financial + Stripe records (money history survives the purge).
  const financialArchive = {
    tenantId,
    businessName: tenant.businessName || null,
    email: tenant.email || null,
    stripeCustomerId: tenant.stripeCustomerId || null,
    stripeSubscriptionId: tenant.stripeSubscriptionId || null,
    stripeConnectAccountId: tenant.stripeConnectAccountId || null,
    subscriptionPlan: tenant.subscriptionPlan || null,
    subscriptionStatus: tenant.subscriptionStatus || null,
    archivedAccount: tenant.account || null,
    purgedAt: new Date().toISOString(),
    purgedBy: actor?.email || actor?.uid || "system",
    dryRunSnapshot: { storageBytes: dr.storage?.bytes ?? null, bookingsCount: dr.bookingsCount ?? null, users: dr.users ?? null },
  };
  await adminDb.collection(PURGE_ARCHIVE).doc(tenantId).set(financialArchive, { merge: true });

  // Audit BEFORE deletion so the trail exists even if a later step fails.
  await logAdminAction({ action: "account.purge", actor, target: { tenantId, businessName: tenant.businessName || null }, details: financialArchive.dryRunSnapshot, req });

  const result = { ok: true, tenantId, deleted: { firestore: false, r2: null, authUsers: 0, sharedPreserved: 0 } };

  // 2) Remove the Firestore subtree (tenant doc + all subcollections).
  try {
    await adminDb.recursiveDelete(tenantRef(tenantId));
    result.deleted.firestore = true;
  } catch (e) { result.firestoreError = e?.message || "recursiveDelete failed"; }

  // 3) Remove R2 objects under the tenant's prefixes.
  if (r2Configured()) {
    try { result.deleted.r2 = await deleteTenantR2Objects(tenantId); }
    catch (e) { result.r2Error = e?.message || "R2 delete failed"; }
  } else {
    result.r2Skipped = "R2 not configured in this environment";
  }

  // 4) Delete tenant-EXCLUSIVE Auth users only. NEVER delete shared users.
  try {
    const users = await analyzeUsers(tenantId);
    result.deleted.sharedPreserved = users.shared.length;
    for (const u of users.exclusive) {
      if (!u.uid) continue;
      try { await adminAuth.deleteUser(u.uid); result.deleted.authUsers += 1; } catch { /* already gone / shared claim */ }
    }
  } catch (e) { result.authError = e?.message || "auth cleanup failed"; }

  // 5) Remove the per-owner guard doc so the owner could re-register later.
  try {
    if (tenant.ownerUid) await adminDb.collection("tenantOwners").doc(tenant.ownerUid).delete();
  } catch { /* non-fatal */ }

  return result;
}

// Convert a flat {"account.x": v} patch into a nested object for set(merge).
function unflatten(flat) {
  const out = {};
  for (const [k, v] of Object.entries(flat)) {
    const parts = k.split(".");
    let cur = out;
    for (let i = 0; i < parts.length - 1; i++) {
      cur[parts[i]] = cur[parts[i]] || {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = v;
  }
  return out;
}
