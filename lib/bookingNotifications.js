// Shared booking-created notification delivery (Issue #1 — Q6/Q7 + #3/#6).
//
// All three paid-booking paths — the Stripe webhook, /api/bookings/verify-payment
// and /api/payment/verify-session — must send the SAME booking-created bundle
// (client confirmation + owner/admin email, plus best-effort agent-portal email
// and confirmation SMS). Previously each had its own near-identical copy gated
// on the payment flag (depositPaid/paidInFull), which caused permanent silent
// drops when a send failed after the flag was already committed.
//
// This helper centralizes that bundle and gates it on the independent claim
// guard (lib/notificationGuard) instead of the payment flag, so:
//   - exactly ONE path sends on success (the others see "sent" and skip), and
//   - a FAILED send releases the claim so a later path / webhook retry re-sends.
// The booking is normalized first (lib/normalizeBookingForEmail) so service /
// add-on names and a de-duplicated address render instead of blank rows.
//
// The free-booking create path does NOT use this (it has no bookingRef race and
// sends inline at creation); every PAID path does.

import { getTenantById, getTenantCatalog, getTenantForm } from "@/lib/tenants";
import { sendBookingCreatedNotifications } from "@/lib/email";
import { sendAgentPortalEmail } from "@/lib/sendAgentPortal";
import { sendBookingConfirmedSms } from "@/lib/sms";
import { normalizeBookingForEmail } from "@/lib/normalizeBookingForEmail";
import {
  claimBookingNotification,
  markBookingNotified,
  releaseBookingNotification,
} from "@/lib/notificationGuard";

/**
 * Deliver the booking-created notification bundle exactly once across all paths.
 *
 * @param {object}  args
 * @param {string}  args.tenantId
 * @param {FirebaseFirestore.DocumentReference} args.bookingRef
 * @param {object}  args.booking     booking data (already flagged paid)
 * @param {string} [args.logPrefix]  e.g. "stripe/webhook"
 * @param {object} [args.tenant]     pre-loaded tenant (optional; loaded if absent)
 * @returns {Promise<"sent"|"skipped"|"failed">}
 */
export async function deliverBookingCreated({ tenantId, bookingRef, booking, logPrefix = "booking", tenant: preTenant }) {
  const won = await claimBookingNotification(bookingRef, "bookingCreated");
  if (!won) {
    console.log(`[${logPrefix}] bookingCreated already sent/claimed`);
    return "skipped";
  }
  try {
    const tenant = preTenant || (await getTenantById(tenantId));
    if (!tenant) throw new Error(`tenant ${tenantId} not found`);

    // Resolve display names + canonical address (best-effort: fall back to the
    // raw booking rather than sending nothing if the catalog can't load).
    let notifyBooking = booking;
    try {
      // Load the catalog and (when the booking came through a named form) the
      // form definition in parallel, so the emails render service/add-on names,
      // a de-duplicated address, AND the tenant's own custom intake answers
      // (parity with the free-create and dashboard-reassign paths).
      const [catalog, form] = await Promise.all([
        getTenantCatalog(tenantId),
        booking.formSlug ? getTenantForm(tenantId, booking.formSlug).catch(() => null) : Promise.resolve(null),
      ]);
      notifyBooking = normalizeBookingForEmail(booking, catalog, form?.customFields || null);
    } catch (e) {
      console.error(`[${logPrefix}] catalog normalize failed, sending raw:`, e?.message || e);
    }

    await sendBookingCreatedNotifications({
      booking: notifyBooking,
      tenant,
      adminEmail: tenant.email || null,
    });
    // Core confirmation accepted for sending — mark sent so no path re-sends.
    await markBookingNotified(bookingRef, "bookingCreated");

    // Ancillary channels are best-effort and not part of the core claim.
    sendAgentPortalEmail({ tenantId, booking: notifyBooking, tenant, reason: "booking" })
      .catch((e) => console.error(`[${logPrefix}] agent portal email FAILED:`, e?.message || e));
    sendBookingConfirmedSms({ booking: notifyBooking, tenant })
      .catch((e) => console.error(`[${logPrefix}] confirmation SMS FAILED:`, e?.message || e));

    console.log(`[${logPrefix}] bookingCreated notifications sent`);
    return "sent";
  } catch (e) {
    // Release the claim so a later path / webhook retry can re-send (no silent drop).
    console.error(`[${logPrefix}] bookingCreated FAILED — releasing claim for retry:`, e?.message || e);
    await releaseBookingNotification(bookingRef, "bookingCreated");
    return "failed";
  }
}
