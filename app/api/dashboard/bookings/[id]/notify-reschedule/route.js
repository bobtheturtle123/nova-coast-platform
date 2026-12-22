import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { sendSms } from "@/lib/sms";
import { logBookingActivity } from "@/lib/activityLog";
import { buildBookingIcs } from "@/lib/ics";
import { sendBookingRescheduled } from "@/lib/email";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const d = await adminAuth.verifyIdToken(auth);
    if (!d.tenantId) return null;
    return { tenantId: d.tenantId };
  } catch { return null; }
}

function fmtWhen(dateStr, timeStr) {
  if (!dateStr) return "the new date";
  const d = new Date(`${dateStr}T${timeStr || "12:00:00"}`);
  const dl = isNaN(d) ? dateStr : d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return timeStr ? `${dl} at ${/^\d/.test(timeStr) ? new Date(`1970-01-01T${timeStr}`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : timeStr}` : dl;
}

// POST — notify the customer/agent that their shoot was rescheduled (email + SMS
// per the tenant's notification settings). Keeps the client in the loop so their
// own calendar reflects the new time.
export async function POST(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const bookingRef = adminDb.collection("tenants").doc(ctx.tenantId).collection("bookings").doc(params.id);
  const snap = await bookingRef.get();
  if (!snap.exists) return Response.json({ error: "Not found" }, { status: 404 });
  const booking = snap.data();
  const tenant  = await getTenantById(ctx.tenantId);
  if (!tenant) return Response.json({ error: "Tenant not found" }, { status: 404 });

  const shootDate = booking.shootDate?.split?.("T")?.[0] || booking.shootDate;
  const shootTime = booking.shootTime || null;
  const whenText  = fmtWhen(shootDate, shootTime);

  let emailSent = false, smsSent = false;

  // Email with an .ics calendar update — respects the appointment_scheduled
  // email preference (default on). A stable UID + incrementing SEQUENCE makes
  // the client's calendar UPDATE the existing event in place on reschedule.
  const emailOn = tenant?.notificationPrefs?.appointment_scheduled?.channels?.email !== false;
  if (emailOn && booking.clientEmail && process.env.RESEND_API_KEY) {
    try {
      const uid      = booking.icsUid || `booking-${params.id}@kyoriaos.com`;
      const sequence = (Number(booking.icsSequence) || 0) + 1;
      await bookingRef.update({ icsUid: uid, icsSequence: sequence });

      // Client is the RSVP attendee → their event updates in place on reschedule.
      const ics = buildBookingIcs({ booking, tenant, shootDate, shootTime, uid, sequence, method: "REQUEST", attendeeEmail: booking.clientEmail, attendeeName: booking.clientName });

      // Redesigned template (shared with the booking PATCH photographer-notify).
      // Time is rendered 12-hour; the late-reschedule fee is client-only.
      await sendBookingRescheduled({
        booking, tenant, shootDate, shootTime,
        to: booking.clientEmail, recipientName: booking.clientName, audience: "client",
        icsContent: ics, icsMethod: "REQUEST",
        feeAmount: Number(booking.rescheduleFee) || 0,
        feeWaived: !!booking.rescheduleFeeWaived,
        remainingBalance: booking.remainingBalance != null ? Number(booking.remainingBalance) : null,
      });
      emailSent = true;
    } catch (e) { console.error("[notify-reschedule] email failed:", e?.message); }
  }

  // SMS — only when the tenant has SMS enabled for appointment updates
  // (opt-in). sendSms no-ops if Twilio isn't configured.
  const smsOn = tenant?.notificationPrefs?.appointment_scheduled?.channels?.sms === true;
  if (smsOn && booking.clientPhone) {
    try {
      await sendSms(booking.clientPhone, `${tenant.businessName || "Your photographer"}: your shoot at ${booking.fullAddress || booking.address || "your property"} has been rescheduled to ${whenText}.`);
      smsSent = true;
    } catch (e) { console.error("[notify-reschedule] SMS failed:", e?.message); }
  }

  // NOTE: the assigned photographer's calendar update (email + .ics + Google
  // push) is handled by the booking PATCH on EVERY reschedule — independent of
  // this client-notify path — so it's not duplicated here. We still send the
  // photographer an SMS if team SMS is enabled.
  let photogNotified = false;
  const photogEmail = booking.photographerEmail || null;
  const photogPhone = booking.photographerPhone || null;
  const biz2 = tenant?.branding?.businessName || tenant?.businessName || "Your studio";
  const teamSmsOn = tenant?.notificationPrefs?.team_appointment_assigned?.channels?.sms === true
                 || tenant?.notificationPrefs?.team_appointment_reminder?.channels?.sms === true;
  if (teamSmsOn && photogPhone) {
    try { await sendSms(photogPhone, `${biz2}: shoot at ${booking.fullAddress || booking.address || "a listing"} rescheduled to ${whenText}.`); photogNotified = true; } catch {}
  }

  const notified = [
    (emailSent || smsSent) && (booking.clientName || "client"),
    photogNotified && (booking.photographerName || "photographer"),
  ].filter(Boolean).join(" & ");
  logBookingActivity(ctx.tenantId, params.id, {
    type:      "reschedule_notice",
    title:     `Reschedule notice sent — ${whenText}`,
    channel:   [emailSent && "email", smsSent && "sms", photogNotified && "photographer"].filter(Boolean).join(" + ") || null,
    recipient: [booking.clientEmail, photogEmail].filter(Boolean).join(", ") || null,
    message:   `Notified ${notified || "no one"} that the shoot at ${booking.fullAddress || booking.address || "the property"} was rescheduled to ${whenText}.`,
  }).catch(() => {});

  return Response.json({ ok: true, emailSent, smsSent, photogNotified });
}
