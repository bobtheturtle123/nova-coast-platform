import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { resolveRange } from "@/lib/dateRange";
import { getEffectivePlan } from "@/lib/plans";
import { aggregateMrr } from "@/lib/platformEconomics";
import { getCostConfig, computeCosts } from "@/lib/platformCosts";
import { getVerifiedBilling, BILLING_STATUS } from "@/lib/platformBilling";

// GET /api/superadmin/billing?range=30d[&start=&end=&tenant=&plan=]
//
// The eight platform-finance figures, shown SEPARATELY and each tagged with its
// basis so verified actuals (from Stripe) are never conflated with plan-based
// estimates:
//   1. Verified MRR            (actual, Stripe active subscriptions)
//   2. ARR                     (actual, = verified MRR × 12)
//   3. Collected               (actual, paid invoices in the window)
//   4. Outstanding / past-due  (actual, open invoices)
//   5. Fee revenue             (actual, application fees in the window)
//   6. Estimated plan-based    (ESTIMATE — assigned plan prices, kept separate)
//   7. Operating expenses      (measured/estimated/unavailable costs)
//   8. Estimated profit+margin (ESTIMATE — derived, labeled)
//
// When the Stripe key is absent (e.g. a preview without the live key) the actual
// figures come back as the last-verified cache (flagged stale) or "unavailable".
// We NEVER substitute an estimate for an actual.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.FINANCE_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const range = resolveRange(url.searchParams.get("range"), {
    start: url.searchParams.get("start"),
    end: url.searchParams.get("end"),
  });
  const tenantFilter = (url.searchParams.get("tenant") || "").trim() || null;
  const planFilter = (url.searchParams.get("plan") || "").trim() || null;
  const monthsInRange = Math.max(1, range.monthKeys.length);

  try {
    // ── Verified actuals from Stripe (window = the selected range) ─────────────
    const window = { gte: Math.floor(range.start.getTime() / 1000), lte: Math.floor(range.end.getTime() / 1000) };
    const verified = await getVerifiedBilling({ window });
    const cents = (v) => (v == null ? null : Math.round(v) / 100);
    const f = verified.figures || {};

    const actual = {
      status: verified.status,
      verifiedAt: verified.verifiedAt,
      stale: verified.stale,
      note: verified.note || null,
      verifiedMrrUsd:   cents(f.mrrCents),
      arrUsd:           cents(f.arrCents),
      collectedUsd:     cents(f.collectedCents),
      outstandingUsd:   cents(f.outstandingCents),
      pastDueUsd:       cents(f.pastDueInvoiceCents),
      feeRevenueUsd:    f.feeRevenueAvailable === false ? null : cents(f.feeRevenueCents),
      feeRevenueBasis:  f.feeRevenueAvailable === false ? "unavailable" : (verified.status === BILLING_STATUS.VERIFIED ? "actual" : verified.status),
      counts:           f.counts || null,
    };

    // ── Estimated plan-based revenue (SEPARATE; always labeled estimated) ──────
    const tenantsSnap = await adminDb.collection("tenants").limit(2000).get();
    let tenants = tenantsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (tenantFilter) tenants = tenants.filter((t) => t.id === tenantFilter);
    if (planFilter) tenants = tenants.filter((t) => getEffectivePlan(t) === planFilter);

    let storageBytes = 0;
    for (const t of tenants) storageBytes += Number(t.storage?.totalBytes) || 0;

    const { mrr: estMrr, trialingPipeline, byPlan, excludedMrr, excludedCount } = aggregateMrr(tenants);
    const estimatedPlanBased = {
      basis: "estimated",
      mrrUsd: estMrr,
      arrUsd: round2(estMrr * 12),
      trialingPipelineUsd: trialingPipeline,
      byPlan,
      excludedMrrUsd: excludedMrr,          // internal/test/demo/complimentary excluded
      excludedCount,
      note: "Derived from assigned plan prices for active subscriptions — an estimate, shown separately from verified Stripe actuals. Internal/test/demo/complimentary accounts are excluded from paying revenue (their infra cost is still counted below).",
    };

    // ── Operating expenses (infra cost counted for ALL tenants incl. test) ─────
    const costConfig = await getCostConfig();
    const costs = computeCosts({ config: costConfig, usage: {}, storageBytes, monthsInRange, usageMeasured: false });

    // ── Estimated profit + margin (derived; labeled estimated) ─────────────────
    // Use the most trustworthy revenue available: verified collected if we have
    // it, else the plan-based estimate. The basis string says which.
    const hasVerifiedCollected = actual.collectedUsd != null && verified.status === BILLING_STATUS.VERIFIED;
    const revenueForMargin = hasVerifiedCollected ? actual.collectedUsd : round2(estMrr * monthsInRange);
    const estimatedProfit = {
      basis: hasVerifiedCollected ? "verified-revenue-minus-estimated-costs" : "estimated",
      revenueUsd: revenueForMargin,
      revenueSource: hasVerifiedCollected ? "verified_collected" : "estimated_plan_based",
      operatingExpensesUsd: costs.totalKnownUsd,
      profitUsd: round2(revenueForMargin - costs.totalKnownUsd),
      marginPct: revenueForMargin > 0 ? round2(((revenueForMargin - costs.totalKnownUsd) / revenueForMargin) * 100) : null,
      note: costs.hasUnavailable
        ? "Some operating costs are unconfigured (unavailable) and excluded — true profit is lower than shown."
        : "Profit is an estimate; operating expenses include infrastructure for test/internal/archived accounts while their resources exist.",
    };

    return Response.json({
      range: { key: range.key, label: range.label, start: range.start.toISOString(), end: range.end.toISOString(), monthsInRange },
      filters: { tenant: tenantFilter, plan: planFilter },
      actual,                       // figures 1–5 (verified / stale / unavailable)
      estimatedPlanBased,           // figure 6 (estimate, separate)
      operatingExpenses: costs,     // figure 7 (lines + byBasis + hasUnavailable)
      estimatedProfit,              // figure 8 (derived, labeled)
      storage: { totalBytes: storageBytes },
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[superadmin/billing] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
