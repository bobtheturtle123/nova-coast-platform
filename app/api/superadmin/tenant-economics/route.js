import { adminDb } from "@/lib/firebase-admin";
import { isSuperAdminVerified, getSuperAdminCtx } from "@/lib/superadmin";
import { resolveRange } from "@/lib/dateRange";
import { getEffectivePlan } from "@/lib/plans";
import { tenantMrr, estimateBookingFeeUsd, amountCollectedUsd } from "@/lib/platformEconomics";
import { monthlyStorageCostUsd, GB } from "@/lib/storage";
import { toCsv, csvResponse } from "@/lib/csv";
import { logAdminAction } from "@/lib/auditLog";

const BOOKING_SCAN_CAP = 8000;

// GET /api/superadmin/tenant-economics?range=30d[&format=csv]
// Per-tenant revenue, measurable cost (storage), and estimated contribution
// margin. Storage cost is MEASURED (bytes × R2 rate); usage costs (email/SMS/AI)
// are platform-wide counters not attributable per tenant → shown as unavailable
// per tenant, never zeroed into the margin silently.
export async function GET(req) {
  if (!(await isSuperAdminVerified(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const range = resolveRange(url.searchParams.get("range"), {
    start: url.searchParams.get("start"),
    end: url.searchParams.get("end"),
  });
  const months = Math.max(1, range.monthKeys.length);
  const wantCsv = url.searchParams.get("format") === "csv";

  try {
    const tenantsSnap = await adminDb.collection("tenants").limit(2000).get();
    const tenants = tenantsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    // Estimated fee revenue + collected GMV per tenant from bookings in range.
    const feeByTenant = {}, gmvByTenant = {}, countByTenant = {};
    let scanTruncated = false, scanError = null;
    try {
      const snap = await adminDb.collectionGroup("bookings")
        .where("createdAt", ">=", range.start)
        .where("createdAt", "<", range.end)
        .limit(BOOKING_SCAN_CAP)
        .get();
      scanTruncated = snap.size >= BOOKING_SCAN_CAP;
      for (const d of snap.docs) {
        const b = d.data();
        const tid = b.tenantId;
        if (!tid) continue;
        const planId = getEffectivePlan(tenants.find((t) => t.id === tid) || {});
        feeByTenant[tid] = round2((feeByTenant[tid] || 0) + estimateBookingFeeUsd(b, planId));
        gmvByTenant[tid] = round2((gmvByTenant[tid] || 0) + amountCollectedUsd(b));
        countByTenant[tid] = (countByTenant[tid] || 0) + 1;
      }
    } catch (e) {
      scanError = e?.message || "booking scan failed";
    }

    const rows = tenants.map((t) => {
      const planId = getEffectivePlan(t);
      const bytes = Number(t.storage?.totalBytes) || 0;
      const subRev = round2(tenantMrr(t) * months);
      const feeRev = scanError ? null : (feeByTenant[t.id] || 0);
      const storageCost = round2(monthlyStorageCostUsd(bytes) * months); // measured
      const revenue = feeRev == null ? subRev : round2(subRev + feeRev);
      const margin = feeRev == null ? null : round2(revenue - storageCost);
      return {
        tenantId: t.id,
        businessName: t.businessName || "",
        plan: planId,
        status: t.subscriptionStatus || "",
        mrr: tenantMrr(t),
        subscriptionRevenueRange: subRev,
        bookingsInRange: scanError ? null : (countByTenant[t.id] || 0),
        gmvCollected: scanError ? null : (gmvByTenant[t.id] || 0),
        feeRevenueEst: feeRev,
        storageGb: round2(bytes / GB),
        storageCostMeasured: storageCost,
        contributionMarginEst: margin,
      };
    }).sort((a, b) => (b.revenue || b.subscriptionRevenueRange || 0) - (a.revenue || a.subscriptionRevenueRange || 0));

    if (wantCsv) {
      const ctx = await getSuperAdminCtx(req);
      await logAdminAction({ action: "export.csv", actor: ctx, target: { report: "tenant-economics", range: range.key }, req });
      const csv = toCsv(rows, [
        { key: "tenantId", label: "Tenant ID" },
        { key: "businessName", label: "Business" },
        { key: "plan", label: "Plan" },
        { key: "status", label: "Status" },
        { key: "mrr", label: "MRR (USD)" },
        { key: "subscriptionRevenueRange", label: "Subscription Revenue (range, USD)" },
        { key: "bookingsInRange", label: "Bookings (range)" },
        { key: "gmvCollected", label: "GMV Collected (USD)" },
        { key: "feeRevenueEst", label: "Est. Fee Revenue (USD)" },
        { key: "storageGb", label: "Storage (GB)" },
        { key: "storageCostMeasured", label: "Storage Cost (range, USD, measured)" },
        { key: "contributionMarginEst", label: "Est. Contribution Margin (USD)" },
      ]);
      return csvResponse(csv, `tenant-economics-${range.key}.csv`);
    }

    return Response.json({
      range: { key: range.key, label: range.label, monthsInRange: months },
      rows,
      scanTruncated,
      scanError,
      note: "Storage cost is measured (bytes × R2 rate). Email/SMS/AI costs are platform-wide and not attributable per tenant — excluded from per-tenant margin (not zeroed). Fee revenue and subscription-over-range are estimates.",
    });
  } catch (err) {
    console.error("[superadmin/tenant-economics] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
