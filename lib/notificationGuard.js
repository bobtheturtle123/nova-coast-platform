// Booking-notification claim guard (Issue #1 — Q6/Q7 hardening).
//
// THE BUG THIS FIXES: every paid-booking notification path (Stripe webhook,
// verify-payment, verify-session) used the payment flag itself — `depositPaid`
// / `paidInFull` — as the notification-dedup key. The payment-state transaction
// flips that flag and commits it, THEN fires notifications best-effort/
// fire-and-forget. If that send fails (Resend down, cold-start timeout, etc.),
// the flag is already `true`, so every other path's `if (depositPaid) return`
// guard skips sending forever. Result: a legitimately-paid booking silently
// gets NO confirmation email, with no retry path. (Matches the user's Q6/Q7.)
//
// THE FIX: track notification state SEPARATELY from payment state, in a
// dedicated `notify` sub-field, and make the send retryable:
//
//   booking.notify = {
//     bookingCreated: { status: "pending"|"sent", claimedAt, sentAt, attempts }
//   }
//
// - claimBookingNotification() atomically claims the right to send in its own
//   transaction (serializable — only ONE path can win, even under a race).
// - On a successful send the caller calls markBookingNotified() → status "sent".
// - On a FAILED send the caller calls releaseBookingNotification() → clears the
//   claim so the next path (or a webhook retry) can re-claim and try again.
//
// A claim older than STALE_MS is considered abandoned (the process that claimed
// it died mid-send) and may be re-claimed, so a crash can't wedge a booking in
// "pending" forever.

import { adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

const STALE_MS = 10 * 60 * 1000; // 10 min: a claim older than this is abandoned.

function toMillis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Atomically claim the right to send a given notification kind for a booking.
 * Returns true only if THIS caller won the claim and must perform the send.
 * Returns false if it is already sent, or already claimed by a live attempt.
 *
 * @param {FirebaseFirestore.DocumentReference} bookingRef
 * @param {string} kind  e.g. "bookingCreated"
 */
export async function claimBookingNotification(bookingRef, kind = "bookingCreated") {
  const field = `notify.${kind}`;
  try {
    let won = false;
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(bookingRef);
      if (!snap.exists) return;
      const state = (snap.data().notify || {})[kind] || null;
      if (state) {
        if (state.status === "sent") return;               // already delivered
        if (state.status === "pending" &&
            Date.now() - toMillis(state.claimedAt) < STALE_MS) return; // live attempt
      }
      tx.set(bookingRef, {
        notify: {
          [kind]: {
            status: "pending",
            claimedAt: FieldValue.serverTimestamp(),
            attempts: ((state && state.attempts) || 0) + 1,
          },
        },
      }, { merge: true });
      won = true;
    });
    return won;
  } catch (e) {
    // A transaction failure must NOT cause a double-send: treat as "not won".
    console.error(`[notificationGuard] claim(${kind}) failed:`, e?.message || e);
    return false;
  }
}

/** Mark a previously-claimed notification as successfully sent. */
export async function markBookingNotified(bookingRef, kind = "bookingCreated") {
  try {
    await bookingRef.set({
      notify: {
        [kind]: { status: "sent", sentAt: FieldValue.serverTimestamp() },
      },
    }, { merge: true });
  } catch (e) {
    console.error(`[notificationGuard] mark(${kind}) failed:`, e?.message || e);
  }
}

/**
 * Release a claim after a FAILED send so another path / retry can re-claim.
 * Clears the pending claim fields but keeps the attempt counter for visibility.
 */
export async function releaseBookingNotification(bookingRef, kind = "bookingCreated") {
  try {
    await bookingRef.set({
      notify: {
        [kind]: { status: "failed", claimedAt: FieldValue.delete() },
      },
    }, { merge: true });
  } catch (e) {
    console.error(`[notificationGuard] release(${kind}) failed:`, e?.message || e);
  }
}
