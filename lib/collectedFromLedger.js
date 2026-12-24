// Authoritative "how much was actually collected" from the booking's payment
// activity ledger (money integrity).
//
// The booking doc's depositAmount / remainingBalance are EXPECTED figures. They
// diverge from reality when a stale payment link captures less than the booking
// later came to owe (see lib/paymentReconcile.js). The payment activity log, by
// contrast, records what Stripe ACTUALLY captured on every path
// (logPaymentActivity -> grossCents). This module reduces that ledger to the
// amount collected toward the booking total and the true outstanding balance so
// a "send remaining balance" link can never ask for less than is really owed.
//
// All amounts are integer CENTS. Pure — no I/O — so it can be unit-tested.

function cents(n) {
  return Math.round(Number(n) || 0);
}

// A ledger entry counts toward the booking total only if it is a SUCCEEDED
// inflow (deposit / balance / full / manual). Tips are excluded because the
// booking total is tip-exclusive. Refunds reduce the collected amount. Failed
// and blocked attempts never count.
function isSettledInflow(e) {
  if (!e) return false;
  const pt = e.paymentType;
  const type = e.type;
  if (pt === "refund" || type === "refund") return false;
  if (pt === "failed" || pt === "blocked" || type === "payment_failed") return false;
  if (e.status && e.status !== "succeeded") return false;
  if (type === "payment" || pt === "deposit" || pt === "balance" || pt === "full" || pt === "manual") {
    return hasNumericGross(e);
  }
  return false;
}

// grossCents must be an actual present number. Number(null) === 0 is finite, so
// a synthesized entry (grossCents: null) would otherwise count as a $0 capture
// and wrongly mark the ledger as present.
function hasNumericGross(e) {
  return e.grossCents != null && Number.isFinite(Number(e.grossCents));
}

function isRefund(e) {
  if (!e) return false;
  return (e.paymentType === "refund" || e.type === "refund") && hasNumericGross(e);
}

/**
 * Sum the net amount actually collected toward the booking total, in cents.
 * @param {Array<object>} entries Raw activity-log docs (must include numeric grossCents/tipCents).
 * @returns {{collectedCents:number, hasLedger:boolean}}
 *   hasLedger is false when no numeric payment entry exists (caller should fall
 *   back to the stored figures rather than assume $0 collected).
 */
export function collectedCentsFromActivity(entries) {
  let paid = 0;
  let refunded = 0;
  let hasLedger = false;
  for (const e of entries || []) {
    if (isSettledInflow(e)) {
      hasLedger = true;
      const gross = cents(e.grossCents);
      const tip = cents(e.tipCents);
      paid += Math.max(0, gross - Math.max(0, tip));
    } else if (isRefund(e)) {
      hasLedger = true;
      refunded += Math.max(0, cents(e.grossCents));
    }
  }
  return { collectedCents: Math.max(0, paid - refunded), hasLedger };
}

/**
 * Reconcile the true outstanding balance in cents.
 *
 * When the ledger is available (or a manual offline amount was recorded), the
 * outstanding balance is computed from what was ACTUALLY collected — never the
 * stored remainingBalance, which may have been finalized from a stale figure.
 * To guarantee we never ask for LESS than is owed, the result is at least the
 * ledger-accurate remaining; when no ledger exists we trust the stored value.
 *
 * @returns {{outstandingCents:number, collectedCents:number, accurateRemainingCents:number, usedLedger:boolean}}
 */
export function reconcileOutstanding({
  totalCents,
  promoCents = 0,
  storedRemainingCents = 0,
  offlineCollectedCents = 0,
  ledgerCollectedCents = null, // null = no ledger available
}) {
  const net = Math.max(0, cents(totalCents) - Math.max(0, cents(promoCents)));
  const offline = Math.max(0, cents(offlineCollectedCents));
  const stored = Math.max(0, cents(storedRemainingCents));

  const haveLedger = ledgerCollectedCents != null;
  // Best-known collected = the larger of the ledger total and any manually
  // recorded offline amount (a manual payment may predate activity logging).
  const collected = Math.max(haveLedger ? Math.max(0, cents(ledgerCollectedCents)) : 0, offline);
  const accurateRemaining = Math.max(0, net - collected);

  if (!haveLedger && offline <= 0) {
    // Nothing to verify against — keep the stored figure as-is.
    return { outstandingCents: stored, collectedCents: collected, accurateRemainingCents: accurateRemaining, usedLedger: false };
  }
  return { outstandingCents: accurateRemaining, collectedCents: collected, accurateRemainingCents: accurateRemaining, usedLedger: true };
}

/**
 * Read a booking's payment activity ledger and reduce it to the amount actually
 * collected. Thin I/O wrapper around collectedCentsFromActivity so the math
 * stays pure/testable. Never throws — a read failure yields hasLedger:false so
 * callers safely fall back to the stored figures.
 * @param {FirebaseFirestore.DocumentReference} bookingRef booking document ref.
 */
export async function loadCollectedCents(bookingRef) {
  try {
    const snap = await bookingRef.collection("activityLog").get();
    const entries = [];
    snap.forEach((d) => entries.push(d.data()));
    return collectedCentsFromActivity(entries);
  } catch {
    return { collectedCents: 0, hasLedger: false };
  }
}
