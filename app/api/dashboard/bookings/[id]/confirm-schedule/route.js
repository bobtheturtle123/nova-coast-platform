import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { sendScheduleConfirmed, sendScheduleProposed, sendBookingRescheduled } from "@/lib/email";
import { fmtTime12, fmtAppointment } from "@/lib/emailTheme";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, uid: decoded.uid };
  } catch { return null; }
}

// POST { action: "confirm" } — confirms the agent's requested date/time
// POST { action: "propose", shootDate: "YYYY-MM-DD", shootTime: "HH:MM" } — sets a different time
export async function POST(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const { action, shootDate: proposedDate, shootTime: proposedTime } = body;

  if (!["confirm", "propose"].includes(action)) {
    return Response.json({ error: "action must be confirm or propose" }, { status: 400 });
  }

  const bookingRef = adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id);
  const doc = await bookingRef.get();
  if (!doc.exists) return Response.json({ error: "Not found" }, { status: 404 });

  const booking = doc.data();
  const tenant  = await getTenantById(ctx.tenantId);

  let finalDate, finalTime;

  if (action === "confirm") {
    finalDate = booking.preferredDate || booking.shootDate;
    // Only use preferredTime if it is a specific HH:MM value — not "morning" / "afternoon" presets
    const rawPreferred = booking.preferredTimeSpecific || booking.preferredTime || booking.shootTime || "";
    finalTime = /^\d{1,2}:\d{2}$/.test(rawPreferred) ? rawPreferred : (booking.shootTime || null);
  } else {
    if (!proposedDate || !proposedTime) {
      return Response.json({ error: "shootDate and shootTime required for propose" }, { status: 400 });
    }
    finalDate = proposedDate;
    finalTime = proposedTime;
  }

  await bookingRef.update({
    shootDate:              finalDate,
    shootTime:              finalTime,
    scheduleApprovalStatus: "confirmed",
    scheduleConfirmedAt:    new Date(),
    scheduleConfirmedBy:    ctx.uid,
  });

  // Send email notification to client
  try {
    if (action === "confirm") {
      await sendScheduleConfirmed({ booking: { ...booking, ...doc.data() }, tenant, shootDate: finalDate, shootTime: finalTime });
    } else {
      await sendScheduleProposed({ booking: { ...booking, ...doc.data() }, tenant, newDate: finalDate, newTime: finalTime });
    }
  } catch (e) {
    console.error("[confirm-schedule] email failed:", e.message);
  }

  // Notify the assigned photographer by email with a calendar invite. The gcal
  // push below only reaches them if they've connected Google — this email
  // guarantees the photographer actually learns the confirmed time. Mirrors the
  // booking PATCH reschedule behavior; photographer audience hides all pricing.
  try {
    const photogEmail = booking.photographerEmail;
    if (photogEmail && process.env.RESEND_API_KEY && finalDate && /^\d{1,2}:\d{2}$/.test(String(finalTime || ""))) {
      let svcNames = [];
      try {
        const { getTenantCatalog } = await import("@/lib/tenants");
        const { resolveBookingServiceNames } = await import("@/lib/bookingServices");
        svcNames = resolveBookingServiceNames(booking, await getTenantCatalog(ctx.tenantId));
      } catch {}
      const svcTxt  = svcNames.join(", ");
      const whenTxt = fmtAppointment(finalDate, finalTime) || "";

      const { buildBookingIcs } = await import("@/lib/ics");
      const uid = booking.icsUid || `booking-${params.id}@kyoriaos.com`;
      const seq = (Number(booking.icsSequence) || 0) + 1;
      await bookingRef.update({ icsUid: uid, icsSequence: seq });
      const ics = buildBookingIcs({
        booking, tenant, shootDate: finalDate, shootTime: finalTime,
        uid, sequence: seq, method: "PUBLISH",
        description: `${whenTxt}\\nClient: ${booking.clientName || ""}${booking.clientPhone ? ` (${booking.clientPhone})` : ""}${svcTxt ? `\\nServices: ${svcTxt}` : ""}`,
      });

      await sendBookingRescheduled({
        booking, tenant, shootDate: finalDate, shootTime: finalTime,
        to: photogEmail, recipientName: booking.photographerName || "",
        audience: "photographer", icsContent: ics, icsMethod: "PUBLISH",
        initialSchedule: true,
        extraRows: svcTxt ? [{ label: "Services", value: svcTxt }] : [],
      });
      console.log(`[confirm-schedule] photographer schedule notice sent to ${photogEmail}`);
    }
  } catch (e) {
    console.error("[confirm-schedule] photographer notify failed:", e?.message);
  }

  // Push to photographer's Google Calendar if connected (fire-and-forget)
  if (action === "confirm" && booking.photographerId && finalDate) {
    try {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://kyoriaos.com";
      const token  = req.headers.get("Authorization")?.replace("Bearer ", "");
      fetch(`${appUrl}/api/dashboard/bookings/${params.id}/push-gcal`, {
        method:  "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body:    JSON.stringify({}),
      }).catch((e) => console.error("[confirm-schedule] gcal push failed:", e.message));
    } catch {}
  }

  return Response.json({ ok: true, shootDate: finalDate, shootTime: finalTime });
}
