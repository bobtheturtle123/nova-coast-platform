import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { computePurgeDryRun } from "@/lib/tenantLifecycle";
import { accountOf, isProtected } from "@/lib/accountClassification";

// GET /api/superadmin/accounts/dry-run
//   ?tenantId=...            → full dry-run for one account
//   ?scope=test|archived     → aggregate preview across a cohort (bounded)
//
// READ-ONLY. Writes nothing. Requires the reserved DESTRUCTIVE capability so
// only the owner can even preview a purge. Returns affected counts, storage to
// be reclaimed, estimated monthly savings, and per-account blockers.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.DESTRUCTIVE);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const tenantId = url.searchParams.get("tenantId");
  const scope = url.searchParams.get("scope");

  if (tenantId) {
    const dr = await computePurgeDryRun(tenantId);
    if (!dr.ok) return Response.json({ error: dr.error }, { status: 404 });
    return Response.json({ dryRun: dr });
  }

  // Cohort aggregate preview (default: everything NOT protected). This drives the
  // "106 legacy accounts" cleanup report. Bounded to the roster size.
  const snap = await adminDb.collection("tenants").orderBy("createdAt", "desc").limit(500).get();
  const candidates = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => {
      if (isProtected(t)) return false;
      const acct = accountOf(t);
      if (scope === "test")     return acct.classification === "test";
      if (scope === "archived") return acct.state === "archived";
      return true; // default: all non-protected
    });

  // Run per-account dry-runs (bounded — this is an owner-triggered report).
  const perAccount = [];
  let totalStorageBytes = 0, totalSavingsUsd = 0, purgeable = 0, blocked = 0;
  for (const t of candidates) {
    const dr = await computePurgeDryRun(t.id);
    if (!dr.ok) continue;
    totalStorageBytes += dr.storage?.bytes || 0;
    totalSavingsUsd += dr.estMonthlySavingsUsd || 0;
    if (dr.canPurge) purgeable += 1; else blocked += 1;
    perAccount.push({
      tenantId: dr.tenantId,
      businessName: dr.businessName,
      email: dr.email,
      classification: dr.classification,
      state: dr.state,
      storageBytes: dr.storage?.bytes || 0,
      bookingsCount: dr.bookingsCount,
      users: dr.users,
      estMonthlySavingsUsd: dr.estMonthlySavingsUsd,
      canPurge: dr.canPurge,
      blockers: dr.blockers,
    });
  }

  return Response.json({
    scope: scope || "all-non-protected",
    candidates: candidates.length,
    purgeable,
    blocked,
    totalStorageBytes,
    totalEstMonthlySavingsUsd: Math.round(totalSavingsUsd * 100) / 100,
    perAccount,
    note: "Read-only preview. No account, data, or media was modified.",
  });
}
