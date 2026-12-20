// Pure classification logic for the historical payment reconciliation.
// Given a normalized payment record + tenant expectations, returns the
// discrepancy flags and the remediation math. No I/O — unit-tested directly.

import { calculatePlatformFee } from "@/lib/plans";

/**
 * @param {object} p normalized payment
 *   { piId, tenantId, bookingId, type, grossCents, currency, destination,
 *     applicationFeeCents, refundedCents, disputed, stripeFeeCents,
 *     architecture, chargeAccount }
 * @param {object} expectations
 *   { expectedDestination, expectedDirectAccount, planId, architecture }
 *
 * Dual-architecture aware. When architecture === "direct" the charge lives ON
 * the connected account (no transfer_data.destination by design) and the tenant
 * is the merchant of record, so the legacy "destination / transfer" checks do
 * not apply — the platform retains only the application fee and there is no
 * platform→tenant transfer to reconcile. When architecture is absent it defaults
 * to "legacy" so historical records (which have no architecture metadata) keep
 * their existing destination-charge classification (§5 missing metadata → legacy).
 */
export function classifyPayment(p, { expectedDestination, expectedDirectAccount, planId, architecture } = {}) {
  const arch = (architecture || p.architecture || "legacy") === "direct" ? "direct" : "legacy";
  if (arch === "direct") return classifyDirectPayment(p, { expectedDirectAccount, planId });

  const flags = [];
  const gross = Math.max(0, Math.round(Number(p.grossCents) || 0));
  const authorizedFeeCents = calculatePlatformFee(gross, planId);
  const actualFeeCents = p.applicationFeeCents != null ? Math.round(Number(p.applicationFeeCents)) : null;
  const viaConnect = !!p.destination;

  if (!viaConnect) {
    flags.push("PLATFORM_ONLY_PAYMENT"); // customer money settled to the platform account
  } else if (expectedDestination && p.destination !== expectedDestination) {
    flags.push("WRONG_DESTINATION");
  }

  // With destination charges the transfer happens automatically (gross - fee),
  // so a missing destination === missing transfer.
  if (!viaConnect) flags.push("MISSING_TRANSFER");

  if (viaConnect && actualFeeCents != null && actualFeeCents > authorizedFeeCents) {
    flags.push("EXCESS_PLATFORM_FEE");
  }
  if (viaConnect && actualFeeCents != null && actualFeeCents < authorizedFeeCents) {
    flags.push("UNDER_COLLECTED_FEE");
  }
  if (p.disputed) flags.push("DISPUTED");
  if ((p.refundedCents || 0) > 0) flags.push("REFUNDED");

  // Money the platform actually retained from this payment.
  const retainedByPlatformCents = viaConnect ? (actualFeeCents || 0) : gross;
  // What the tenant should have ended up with (before Stripe processing fees,
  // which Stripe deducts from the platform on destination charges).
  const expectedTenantNetCents = Math.max(0, gross - authorizedFeeCents - (p.refundedCents || 0));
  const actualTransferredCents = viaConnect ? Math.max(0, gross - (actualFeeCents || 0)) : 0;
  // Remaining potentially owed to the tenant (remediation worksheet input).
  const remainingOwedToTenantCents = Math.max(0, expectedTenantNetCents - actualTransferredCents);

  return {
    flags,
    viaConnect,
    authorizedFeeCents,
    actualFeeCents,
    retainedByPlatformCents,
    expectedTenantNetCents,
    actualTransferredCents,
    remainingOwedToTenantCents,
    architecture: "legacy",
    ok: flags.length === 0,
  };
}

/**
 * Direct-charge classification. The charge settled ON the connected account, so
 * the tenant already holds (gross − application fee) on their own Stripe balance
 * — there is no platform→tenant transfer and no destination to verify. The only
 * reconciliation concerns are: the charge landed on the EXPECTED account, and
 * the application fee the platform collected matches the authorized fee.
 */
function classifyDirectPayment(p, { expectedDirectAccount, planId }) {
  const flags = [];
  const gross = Math.max(0, Math.round(Number(p.grossCents) || 0));
  const authorizedFeeCents = calculatePlatformFee(gross, planId);
  const actualFeeCents = p.applicationFeeCents != null ? Math.round(Number(p.applicationFeeCents)) : null;
  const chargeAccount = p.chargeAccount || p.destination || null;

  // The charge must live on a connected account for a direct payment.
  const onConnectedAccount = !!chargeAccount;
  if (!onConnectedAccount) {
    flags.push("DIRECT_MISSING_ACCOUNT"); // marked direct but no connected-account context
  } else if (expectedDirectAccount && chargeAccount !== expectedDirectAccount) {
    flags.push("WRONG_DIRECT_ACCOUNT");
  }

  if (actualFeeCents != null && actualFeeCents > authorizedFeeCents) flags.push("EXCESS_PLATFORM_FEE");
  if (actualFeeCents != null && actualFeeCents < authorizedFeeCents) flags.push("UNDER_COLLECTED_FEE");
  if (p.disputed) flags.push("DISPUTED");
  if ((p.refundedCents || 0) > 0) flags.push("REFUNDED");

  // The platform retains the application fee only; the rest stayed with the
  // tenant on their own balance (minus Stripe fees, which the tenant pays).
  const retainedByPlatformCents = actualFeeCents || 0;
  // Tenant's net before Stripe processing fees (which Stripe deducts from the
  // tenant's own balance on direct charges, so they are not a platform liability).
  const expectedTenantNetCents = Math.max(0, gross - authorizedFeeCents - (p.refundedCents || 0));
  // No platform→tenant transfer occurs on direct charges.
  const actualTransferredCents = 0;
  const remainingOwedToTenantCents = 0;

  return {
    flags,
    viaConnect: onConnectedAccount,
    onConnectedAccount,
    chargeAccount,
    authorizedFeeCents,
    actualFeeCents,
    retainedByPlatformCents,
    expectedTenantNetCents,
    actualTransferredCents,
    remainingOwedToTenantCents,
    architecture: "direct",
    ok: flags.length === 0,
  };
}

// CSV helpers (no sensitive fields — ids and amounts only).
export function reconciliationCsv(rows) {
  const headers = [
    "paymentId", "created", "tenantId", "bookingId", "type", "grossCents", "currency",
    "architecture", "destination", "chargeAccount", "expectedDestination", "expectedDirectAccount",
    "viaConnect", "authorizedFeeCents", "actualFeeCents",
    "retainedByPlatformCents", "expectedTenantNetCents", "actualTransferredCents",
    "remainingOwedToTenantCents", "refundedCents", "disputed", "flags",
  ];
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => esc(h === "flags" ? (r.flags || []).join("|") : r[h])).join(",")),
  ].join("\n");
}
