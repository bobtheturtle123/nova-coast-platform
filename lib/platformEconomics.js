// Revenue & contribution-margin math for the Super Admin portal.
//
// MRR uses the REAL plan prices from lib/plans.js (the legacy
// /api/superadmin/stats used wrong plan ids and undercounted). Transaction-fee
// revenue is ESTIMATED from paid bookings × the tenant's effective fee bps —
// the booking record does not store the actual Stripe application fee, so this
// is explicitly an estimate, never presented as measured.

import { PLANS, getEffectivePlan, getPlan, calculatePlatformFee, isUnlimitedTenant } from "@/lib/plans";

// Monthly recurring revenue contributed by one tenant (USD).
// Only genuinely-billed active subscriptions count. Unlimited / fee-exempt /
// comped accounts contribute $0 (their plan price is 0). Trials are excluded
// from MRR (report them separately as pipeline, not revenue).
export function tenantMrr(tenant) {
  if (!tenant) return 0;
  if (tenant.subscriptionStatus !== "active") return 0;
  if (isUnlimitedTenant(tenant)) return 0;
  const plan = getPlan(getEffectivePlan(tenant));
  // Annual subscribers still contribute monthly-equivalent revenue.
  if (tenant.billingInterval === "year" || tenant.subscriptionInterval === "year") {
    return Number(plan.yearlyMonthly) || 0;
  }
  return Number(plan.monthlyPrice) || 0;
}

// Aggregate MRR across tenants, plus a breakdown by plan and a trial pipeline.
export function aggregateMrr(tenants = []) {
  let mrr = 0;
  let trialingPipeline = 0;
  const byPlan = {};
  for (const t of tenants) {
    const planId = getEffectivePlan(t);
    if (t.subscriptionStatus === "active" && !isUnlimitedTenant(t)) {
      const amt = tenantMrr(t);
      mrr += amt;
      byPlan[planId] = round2((byPlan[planId] || 0) + amt);
    } else if (t.subscriptionStatus === "trialing") {
      trialingPipeline += Number(getPlan(planId).monthlyPrice) || 0;
    }
  }
  return { mrr: round2(mrr), trialingPipeline: round2(trialingPipeline), byPlan };
}

// Estimated platform transaction-fee revenue for ONE paid booking (USD).
// Uses the amount actually collected (deposit + balance where paid) × the
// tenant's effective fee bps via the canonical calculatePlatformFee (which
// honors the $1.50 floor and fee-exemption). Returns 0 for fee-exempt tenants.
export function estimateBookingFeeUsd(booking, planId) {
  if (!booking) return 0;
  const paidUsd = amountCollectedUsd(booking);
  if (paidUsd <= 0) return 0;
  const feeCents = calculatePlatformFee(Math.round(paidUsd * 100), planId);
  return round2(feeCents / 100);
}

// How much money the platform actually collected from the client on a booking,
// based on stored paid flags (never re-derives payment — mirrors the booking
// money model). Used both for GMV and fee estimation.
export function amountCollectedUsd(booking) {
  if (!booking) return 0;
  const total = num(booking.totalPrice);
  if (booking.paidInFull) return total;
  let paid = 0;
  if (booking.depositPaid) paid += num(booking.depositAmount);
  if (booking.balancePaid) paid += num(booking.remainingBalance);
  return round2(paid);
}

function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

export { PLANS };
