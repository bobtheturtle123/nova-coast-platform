// Payment capture reconciliation (money integrity).
//
// Historically the webhook / verify-payment finalizers wrote a booking's paid
// status and remaining balance from the booking DOC's expected figures
// (`depositAmount`, `totalPrice`, `remainingBalance`) and never checked what
// Stripe actually captured (`payment_intent.amount_received` /
// `checkout.session.amount_total`). That is safe only while the amount on the
// Stripe link equals the amount the doc expects. It diverges when the booking
// total/deposit is edited AFTER a payment link was already issued: the old link
// still charges the OLD amount, but the finalizer would mark the booking
// `paidInFull` / `balancePaid` (and unlock the gallery) using the NEW expected
// figures — i.e. report the booking settled when Stripe captured less than owed
// ("paying only half").
//
// This module is the single, pure decision point. It compares what Stripe
// actually captured against the amount that payment was expected to cover and
// returns the authoritative fields to write. It performs NO I/O so it can be
// unit-tested exhaustively. All amounts are integer CENTS.
//
// Guiding rule: never mark a booking complete or unlock a gallery unless the
// captured amount covers what was owed. On any shortfall, record the real
// amount, leave the true remainder outstanding, and signal an alert — erring
// toward the studio collecting the full amount, never toward under-collection.

// Captured may legitimately exceed the expected by rounding or an added tip, so
// "covered" allows the captured amount to fall at most this many cents short of
// the expected owed amount. One cent absorbs float/rounding noise without ever
// excusing a real underpayment.
export const PAYMENT_TOLERANCE_CENTS = 1;

function toCents(n) {
  return Math.max(0, Math.round(Number(n) || 0));
}

// ── Tip exclusion ──────────────────────────────────────────────────────────
// A tip is money for the photographer's effort, NOT payment toward the service
// price. Stripe captures the tip together with the first payment
// (`amount_received` / `amount_total` INCLUDE it), while the booking's expected
// figures (`totalPrice`, `depositAmount`, `remainingBalance`) EXCLUDE it. If we
// reconciled the tip-inclusive captured amount against the tip-excluded expected
// amount, a tip could push `covered` true and silently mask a real service
// shortfall. So we strip the tip out of the captured amount before reconciling.
//
// Authoritative source is the PI/session metadata `tipCents` (set at creation);
// we fall back to the booking's stored `tipAmount` (dollars) for the first
// payment. Balance payments carry no tip unless their own metadata says so.

/** Tip (cents) attributable to THIS payment. */
export function tipCentsForPayment(pi, booking, type) {
  const metaTip = Number(pi?.metadata?.tipCents);
  if (Number.isFinite(metaTip) && metaTip >= 0) return Math.round(metaTip);
  // No per-payment tip metadata: only the FIRST payment (deposit/full) carried
  // the tip historically; balance payments did not.
  if (type === "balance") return 0;
  return Math.max(0, Math.round((Number(booking?.tipAmount) || 0) * 100));
}

/** Captured amount (cents) with the tip removed — i.e. money toward the service. */
export function serviceCapturedCents(pi, booking, type, capturedCents) {
  return Math.max(0, toCents(capturedCents) - tipCentsForPayment(pi, booking, type));
}

/**
 * @param {object}  args
 * @param {"deposit"|"full"|"balance"} args.type        Payment stage.
 * @param {number}  args.capturedCents                  What Stripe actually captured (amount_received / amount_total).
 * @param {number}  args.expectedOwedCents              What THIS payment was expected to cover.
 * @param {number}  args.totalCents                     The booking's full total (tip-excluded), for deposit remainder math.
 * @param {number} [args.currentRemainingCents]         Current outstanding balance (used for partial "balance" payments).
 * @param {number} [args.toleranceCents]
 * @returns {{covered:boolean, shortfallCents:number, capturedCents:number, unlockGallery:boolean, updates:object}}
 */
export function reconcilePayment({
  type,
  capturedCents,
  expectedOwedCents,
  totalCents,
  currentRemainingCents,
  toleranceCents = PAYMENT_TOLERANCE_CENTS,
}) {
  const captured = toCents(capturedCents);
  const expected = toCents(expectedOwedCents);
  const total    = toCents(totalCents);
  const tol      = Math.max(0, Math.round(Number(toleranceCents) || 0));

  const covered = captured + tol >= expected;
  const shortfallCents = covered ? 0 : expected - captured;

  const updates = {};
  let unlockGallery = false;

  if (type === "deposit") {
    // A deposit payment arrived. It never, by itself, completes a booking —
    // unless it happens to cover the entire total.
    updates.depositPaid = true;
    updates.status = "requested";
    // Remaining after the deposit. Happy path: total minus the configured
    // deposit. Shortfall (stale smaller link): compute from what actually
    // arrived so MORE stays owed, never less.
    const remainingCents = covered
      ? Math.max(0, total - expected)
      : Math.max(0, total - captured);
    if (remainingCents <= tol) {
      updates.depositPaid = true;
      updates.balancePaid = true;
      updates.paidInFull = true;
      updates.remainingBalance = 0;
      unlockGallery = true;
    } else {
      updates.remainingBalance = remainingCents / 100;
    }
  } else if (type === "full") {
    if (covered) {
      updates.depositPaid = true;
      updates.balancePaid = true;
      updates.paidInFull = true;
      updates.remainingBalance = 0;
      updates.status = "requested";
      unlockGallery = true;
    } else {
      // Under-captured "full" payment — DO NOT complete or unlock. Record that
      // a payment landed and leave the true remainder outstanding so the studio
      // can collect the difference.
      updates.depositPaid = true;
      updates.status = "requested";
      updates.remainingBalance = Math.max(0, total - captured) / 100;
    }
  } else if (type === "balance") {
    if (covered) {
      updates.balancePaid = true;
      updates.paidInFull = true;
      updates.remainingBalance = 0;
      updates.status = "completed";
      unlockGallery = true;
    } else {
      // Partial balance payment — reduce what is owed but keep the booking open
      // and the gallery locked until the balance is actually cleared.
      const curRem = toCents(currentRemainingCents);
      updates.remainingBalance = Math.max(0, curRem - captured) / 100;
    }
  } else {
    throw new Error(`reconcilePayment: unknown type "${type}"`);
  }

  return { covered, shortfallCents, capturedCents: captured, unlockGallery, updates };
}
