// Revenue & contribution-margin math for the Super Admin portal.
//
// MRR uses the REAL plan prices from lib/plans.js (the legacy
// /api/superadmin/stats used wrong plan ids and undercounted). Transaction-fee
// revenue is ESTIMATED from paid bookings × the tenant's effective fee bps —
// the booking record does not store the actual Stripe application fee, so this
// is explicitly an estimate, never presented as measured.

import { PLANS, getEffectivePlan, getPlan, calculatePlatformFee, isUnlimitedTenant } from "@/lib/plans";
import { accountOf, CLASSIFICATION } from "@/lib/accountClassification";

// Classifications whose subscription revenue is NOT counted as paying MRR.
const NON_PAYING_CLASSES = new Set([CLASSIFICATION.INTERNAL, CLASSIFICATION.TEST, CLASSIFICATION.DEMO]);

// Whether a tenant is EXPLICITLY excluded from paying-tenant revenue.
// Conservative: an un-triaged tenant (no stored classification) is NOT excluded
// here, so seeding is what actually drops legacy test accounts out of MRR —
// nothing changes for tenants that have never been classified. Complimentary and
// unlimited/fee-exempt accounts are always excluded (they are billed $0 anyway).
export function isExcludedFromPayingRevenue(tenant) {
  if (!tenant) return false;
  if (isUnlimitedTenant(tenant)) return true;
  const acct = accountOf(tenant);
  if (acct.complimentary) return true;
  if (acct.seeded && NON_PAYING_CLASSES.has(acct.classification)) return true;
  return false;
}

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
// Explicitly-classified non-paying accounts (internal/test/demo), complimentary
// accounts, and unlimited/fee-exempt tenants are excluded from paying MRR; their
// would-be plan value is reported separately as `excludedMrr` for transparency
// (and their infrastructure cost is still counted elsewhere while resources
// exist). Pass { excludeNonPaying: false } to get the legacy raw sum.
export function aggregateMrr(tenants = [], { excludeNonPaying = true } = {}) {
  let mrr = 0;
  let excludedMrr = 0;
  let excludedCount = 0;
  let trialingPipeline = 0;
  const byPlan = {};
  for (const t of tenants) {
    const planId = getEffectivePlan(t);
    if (t.subscriptionStatus === "active" && !isUnlimitedTenant(t)) {
      const amt = tenantMrr(t);
      if (excludeNonPaying && isExcludedFromPayingRevenue(t)) {
        excludedMrr += amt;
        excludedCount += 1;
        continue;
      }
      mrr += amt;
      byPlan[planId] = round2((byPlan[planId] || 0) + amt);
    } else if (t.subscriptionStatus === "trialing") {
      trialingPipeline += Number(getPlan(planId).monthlyPrice) || 0;
    }
  }
  return {
    mrr: round2(mrr),
    trialingPipeline: round2(trialingPipeline),
    byPlan,
    excludedMrr: round2(excludedMrr),
    excludedCount,
  };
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
