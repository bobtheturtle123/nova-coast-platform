import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { resolveRange } from "@/lib/dateRange";
import { getEffectivePlan } from "@/lib/plans";
import { aggregateMrr, estimateBookingFeeUsd, amountCollectedUsd } from "@/lib/platformEconomics";
import { getCostConfig, computeCosts } from "@/lib/platformCosts";

const BOOKING_SCAN_CAP = 5000;

// GET /api/superadmin/overview?range=30d[&start=&end=]
// Platform KPIs for a date window: accounts, MRR, bookings + GMV + estimated
// fee revenue, usage counters, estimated operating costs, contribution margin.
// Every figure carries a basis so measured / estimated / unavailable are never
// conflated, and unknown costs are never treated as zero.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.FINANCE_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const range = resolveRange(url.searchParams.get("range"), {
    start: url.searchParams.get("start"),
    end: url.searchParams.get("end"),
  });
  const monthsInRange = Math.max(1, range.monthKeys.length);

  try {
    // ── Tenants ──────────────────────────────────────────────────────────────
    const tenantsSnap = await adminDb.collection("tenants").limit(2000).get();
    const tenants = tenantsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const planByTenant = {};
    let storageBytes = 0;
    for (const t of tenants) {
      planByTenant[t.id] = getEffectivePlan(t);
      storageBytes += Number(t.storage?.totalBytes) || 0;
    }
    const active   = tenants.filter((t) => t.subscriptionStatus === "active").length;
    const trialing = tenants.filter((t) => t.subscriptionStatus === "trialing").length;
    const past_due = tenants.filter((t) => t.subscriptionStatus === "past_due").length;
    const canceled = tenants.filter((t) => t.subscriptionStatus === "canceled").length;
    const { mrr, trialingPipeline, byPlan, excludedMrr, excludedCount } = aggregateMrr(tenants);

    // ── Bookings in range (collection-group across all tenants) ───────────────
    let bookingsInRange = 0, gmvCollected = 0, feeRevenue = 0, scanTruncated = false;
    try {
      const snap = await adminDb.collectionGroup("bookings")
        .where("createdAt", ">=", range.start)
        .where("createdAt", "<", range.end)
        .limit(BOOKING_SCAN_CAP)
        .get();
      scanTruncated = snap.size >= BOOKING_SCAN_CAP;
      for (const d of snap.docs) {
        const b = d.data();
        bookingsInRange += 1;
        gmvCollected += amountCollectedUsd(b);
        const planId = planByTenant[b.tenantId] || "solo";
        feeRevenue += estimateBookingFeeUsd(b, planId);
      }
    } catch (e) {
      // A missing composite index surfaces here — report it rather than silently zero.
      scanTruncated = false;
      feeRevenue = null; gmvCollected = null; bookingsInRange = null;
      var bookingScanError = e?.message || "booking scan failed";
    }

    // ── Usage counters over the range's months ────────────────────────────────
    const usageDocs = await Promise.all(
      range.monthKeys.map((k) => adminDb.collection("_platformStats").doc(k).get())
    );
    const usage = { aiCalls: 0, aiTokensEst: 0, smsSent: 0, emailsSent: 0, uploadsCount: 0, uploadBytes: 0, aiFallbackCalls: 0 };
    for (const doc of usageDocs) {
      if (!doc.exists) continue;
      const d = doc.data();
      for (const k of Object.keys(usage)) usage[k] += Number(d[k]) || 0;
    }
    const usageMeasured = range.wholeMonths; // sub-month ranges can't be exact from monthly counters

    // ── Operating costs (measured / estimated / manual / unavailable) ─────────
    const costConfig = await getCostConfig();
    const costs = computeCosts({
      config: costConfig,
      usage,
      storageBytes,
      monthsInRange,
      usageMeasured,
    });

    // ── Contribution margin (estimated) ───────────────────────────────────────
    const subscriptionRevenueRange = round2(mrr * monthsInRange); // assumes stable membership
    const totalRevenueRange = round2(subscriptionRevenueRange + (feeRevenue || 0));
    const contributionMargin = round2(totalRevenueRange - costs.totalKnownUsd);

    return Response.json({
      range: { key: range.key, label: range.label, start: range.start.toISOString(), end: range.end.toISOString(), monthsInRange },
      accounts: { total: tenants.length, active, trialing, past_due, canceled, byPlan },
      revenue: {
        mrr,
        mrrBasis: "estimated",            // plan-based; see /billing for Stripe-verified actuals
        excludedMrr,                      // active subs excluded as non-paying (internal/test/demo/complimentary)
        excludedCount,
        trialingPipeline,
        subscriptionRevenueRange,
        feeRevenue,                       // estimated; null if scan failed
        feeRevenueBasis: feeRevenue == null ? "unavailable" : "estimated",
        totalRevenueRange,
      },
      bookings: { inRange: bookingsInRange, gmvCollected, scanTruncated, error: typeof bookingScanError !== "undefined" ? bookingScanError : null },
      usage: { ...usage, basis: usageMeasured ? "measured" : "estimated" },
      storage: { totalBytes: storageBytes, totalGb: round2(storageBytes / (1024 ** 3)) },
      costs,                               // { lines, totalKnownUsd, hasUnavailable, byBasis }
      margin: {
        contributionMargin,
        basis: "estimated",
        note: costs.hasUnavailable
          ? "Some operating costs are unconfigured (unavailable) and are excluded — true margin is lower than shown."
          : "Subscription revenue over the range assumes stable membership; fee revenue is estimated from paid bookings.",
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[superadmin/overview] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
