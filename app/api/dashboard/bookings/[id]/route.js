import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { sendBookingApproved, sendPhotographerAssignment, sendBookingRescheduled } from "@/lib/email";
import { fmtTime12, fmtAppointment } from "@/lib/emailTheme";
import { getTenantById } from "@/lib/tenants";
import { resolveQcScope } from "@/lib/qcScope";
import { recomputeBalance } from "@/lib/bookingBalance";
import { sanitizeAdditionalClients, buildClientEmails } from "@/lib/bookingContacts";
import { sanitizeAdditionalAppointments, changedAppointments, appointmentIcsUid } from "@/lib/bookingAppointments";
import { v4 as uuidv4 } from "uuid";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return {
      tenantId: decoded.tenantId,
      role: decoded.role || (decoded.memberId ? "photographer" : "owner"),
      actorName: decoded.name || decoded.email || "A team member",
      uid: decoded.uid,
      email: decoded.email,
      memberId: decoded.memberId,
    };
  } catch { return null; }
}

export async function GET(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const doc = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id)
    .get();

  if (!doc.exists) return Response.json({ error: "Not found" }, { status: 404 });
  const data = doc.data();

  // QC isolation: a restricted QC may only view a booking assigned to them.
  const qc = await resolveQcScope(ctx);
  if (qc.restrict && data.qcId !== qc.memberId) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  for (const key of [
    "createdAt", "updatedAt", "preferredDate", "shootDate",
    // Contract/agreement timestamps — needed so the client can render a valid
    // "Agreed to Service Agreement" date on screen and in the downloaded PDF.
    "contractSignedAt", "contractCounterSignedAt", "agreementSignedAt",
  ]) {
    if (data[key]?._seconds) data[key] = new Date(data[key]._seconds * 1000).toISOString();
    else if (data[key]?.toDate) data[key] = data[key].toDate().toISOString();
  }
  return Response.json({ booking: { id: doc.id, ...data } });
}

export async function PATCH(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();

  const isPrivileged = ctx.role === "owner" || ctx.role === "admin";

  // Financial overrides are restricted to owners and admins only
  const FINANCIAL_FIELDS = new Set([
    "depositPaid", "depositAmount", "balancePaid", "remainingBalance",
    "offlinePaymentAmount", "offlinePaymentMethod", "offlinePaymentNote", "totalPrice",
  ]);
  for (const key of FINANCIAL_FIELDS) {
    if (body[key] !== undefined && !isPrivileged) {
      return Response.json({ error: "Insufficient permissions to modify payment fields" }, { status: 403 });
    }
  }

  const allowed = [
    // Scheduling & status
    "status", "workflowStatus", "shootDate", "shootTime", "shootDuration", "preferredTime",
    "additionalAppointments",
    // Reschedule fee (0 when waived) + waived flag
    "rescheduleFee", "rescheduleFeeWaived",
    // Photographer assignment
    "photographerId", "photographerEmail", "photographerName", "photographerPhone",
    "additionalPhotographers",
    // QC assignment
    "qcId", "qcName", "qcEmail",
    // Listing flag
    "isListing",
    // Dashboard visibility
    "hidden",
    // Notes & website
    "notes", "propertyWebsite",
    // Client info
    "clientName", "clientEmail", "clientPhone",
    // Additional agents on the same order (co-clients)
    "additionalClients",
    // Property / address
    "address", "unit", "addressLine", "city", "state", "zip", "fullAddress", "squareFootage", "propertyType",
    // Services
    "packageId", "serviceIds", "addonIds", "retainerIds", "customLineItems", "totalPrice",
    // Promo
    "promoCode", "promoDiscount",
    // Payment overrides (privileged only — enforced above)
    "depositPaid", "depositAmount", "balancePaid", "paidInFull", "remainingBalance",
    "offlinePaymentAmount", "offlinePaymentMethod", "offlinePaymentNote",
  ];
  const update = {};
  for (const k of allowed) {
    if (body[k] !== undefined) update[k] = body[k];
  }
  if (update.clientEmail) update.clientEmail = update.clientEmail.toLowerCase().trim();
  update.updatedAt = new Date();

  const tenantRef  = adminDb.collection("tenants").doc(ctx.tenantId);
  const bookingRef = tenantRef.collection("bookings").doc(params.id);
  const [tenantSnap, prevSnap] = await Promise.all([tenantRef.get(), bookingRef.get()]);
  // A canceled subscription stops new work, but existing listings stay
  // manageable: publishing/unpublishing the website, hiding, notes and status
  // are always allowed. Only broader edits are blocked.
  const MANAGE_WHEN_CANCELED = new Set([
    "propertyWebsite", "hidden", "notes", "status", "workflowStatus", "updatedAt",
    // Recording payments received on existing bookings is allowed when canceled.
    "depositPaid", "balancePaid", "paidInFull", "remainingBalance", "depositAmount",
    "offlinePaymentAmount", "offlinePaymentMethod",
  ]);
  const touchedKeys = Object.keys(update);
  const onlyManageFields = touchedKeys.length > 0 && touchedKeys.every((k) => MANAGE_WHEN_CANCELED.has(k));
  if (tenantSnap.exists && tenantSnap.data().subscriptionStatus === "canceled" && !onlyManageFields) {
    return Response.json({ error: "Your subscription has ended. Reactivate your membership to modify bookings." }, { status: 403 });
  }
  const prev = prevSnap.data() || {};

  // QC isolation: a restricted QC may only edit a booking assigned to them, and
  // may never reassign the QC (that would let them hand a listing to another QC
  // or grab one that isn't theirs).
  const qcScope = await resolveQcScope(ctx);
  if (qcScope.restrict) {
    if (prev.qcId !== qcScope.memberId) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    delete update.qcId; delete update.qcName; delete update.qcEmail;
  }

  // Additional agents / primary email changed → sanitize, drop any duplicate of
  // the primary, and recompute the denormalized clientEmails array the agent
  // portal queries. Also upsert each additional agent as a customer so they get
  // a portal token (best-effort; never blocks the save).
  const primaryEmail = (update.clientEmail ?? prev.clientEmail ?? "").toLowerCase().trim();
  if (update.additionalClients !== undefined || update.clientEmail !== undefined) {
    const sourceList = update.additionalClients !== undefined
      ? update.additionalClients
      : prev.additionalClients;
    const additionalClients = sanitizeAdditionalClients(sourceList)
      .filter((a) => a.email !== primaryEmail);
    update.additionalClients = additionalClients;
    update.clientEmails = buildClientEmails(primaryEmail, additionalClients);

    if (update.additionalClients !== undefined) {
      for (const ac of additionalClients) {
        try {
          const key = Buffer.from(ac.email).toString("base64").replace(/[+/=]/g, "");
          const ref = tenantRef.collection("agents").doc(key);
          const snap = await ref.get();
          if (!snap.exists) {
            await ref.set({
              id: key, name: ac.name, email: ac.email, phone: ac.phone,
              totalOrders: 1, totalSpent: 0, lastOrderAt: new Date(), createdAt: new Date(),
            });
          } else {
            await ref.update({ name: ac.name || snap.data().name, phone: ac.phone || snap.data().phone });
          }
        } catch (e) { console.error("[booking/PATCH] additional-agent upsert failed:", e?.message); }
      }
    }
  }

  // Additional appointments → give each a STABLE id (carried forward from the
  // prior save) so its calendar event + .ics UID never shift across reorders or
  // deletes. Preserve date/time and any twilight/label flags.
  if (update.additionalAppointments !== undefined) {
    update.additionalAppointments = sanitizeAdditionalAppointments(
      update.additionalAppointments, prev.additionalAppointments
    );
  }

  // Auto-compute paidInFull when both deposit and balance are marked paid
  if (update.depositPaid !== undefined || update.balancePaid !== undefined) {
    const effectiveDeposit = update.depositPaid ?? prev.depositPaid;
    const effectiveBalance = update.balancePaid ?? prev.balancePaid;
    if (effectiveDeposit && effectiveBalance) update.paidInFull = true;
    else update.paidInFull = false;
  }

  // Auto-advance workflowStatus when payment is marked as complete
  const nowPaid = update.paidInFull ?? (update.balancePaid || update.depositPaid
    ? ((update.depositPaid ?? prev.depositPaid) && (update.balancePaid ?? prev.balancePaid))
    : null);
  if (nowPaid && prev.galleryId) {
    try {
      const galRef  = adminDb.collection("tenants").doc(ctx.tenantId)
        .collection("galleries").doc(prev.galleryId);
      const galSnap = await galRef.get();
      if (galSnap.exists) {
        // Unlock the gallery so the agent can download. Stamp unlockedAt so the
        // cleanup cron can remove the (now-unneeded) previews 30+ days later.
        if (!galSnap.data()?.unlocked) {
          await galRef.update({ unlocked: true, unlockedAt: new Date() });
        }
        // Auto-advance workflowStatus to completed if delivered and no pending revisions
        if (galSnap.data()?.delivered && (prev.workflowStatus === "delivered" || prev.workflowStatus === "appointment_confirmed" || prev.workflowStatus === "booked")) {
          const pendRev = await adminDb.collection("tenants").doc(ctx.tenantId)
            .collection("revisionRequests")
            .where("bookingId", "==", params.id).where("status", "==", "pending").limit(1).get();
          if (pendRev.empty) update.workflowStatus = "completed";
        }
      }
    } catch (e) { console.error("[booking/PATCH] payment unlock failed (non-fatal):", e?.message); }
  }

  // Recalculate the balance when totalPrice changes (e.g. adding/removing custom
  // line items). A paid deposit is never re-derived — see lib/bookingBalance.
  if (update.totalPrice !== undefined && isPrivileged) {
    const depositPaid = update.depositPaid ?? prev.depositPaid ?? false;
    const balancePaid = update.balancePaid ?? prev.balancePaid ?? false;
    // Only fetch the tenant when we actually need the deposit % (nothing paid).
    let depositPct = 0.5;
    if (!depositPaid && !balancePaid && !update.paidInFull) {
      const tenant = await getTenantById(ctx.tenantId);
      depositPct = Number(tenant?.bookingConfig?.depositPercent ?? 50) / 100;
    }
    const result = recomputeBalance({
      newTotal:     Number(update.totalPrice) || 0,
      discount:     Number(update.promoDiscount ?? prev.promoDiscount ?? 0),
      depositPaid,
      balancePaid,
      paidInFull:   update.paidInFull ?? prev.paidInFull ?? false,
      priorDeposit: Number(prev.depositAmount) || 0,
      depositPct,
    });
    if (result.depositAmount !== undefined) update.depositAmount = result.depositAmount;
    update.remainingBalance = result.remainingBalance;
  }

  // Re-lock gallery when a new service is added post-delivery and raises the total
  if (update.totalPrice !== undefined && isPrivileged && prev.galleryId) {
    const prevTotal = Number(prev.totalPrice) || 0;
    const newTotal  = Number(update.totalPrice) || 0;
    if (newTotal > prevTotal) {
      try {
        const galRef  = adminDb.collection("tenants").doc(ctx.tenantId)
          .collection("galleries").doc(prev.galleryId);
        const galSnap = await galRef.get();
        if (galSnap.exists && galSnap.data()?.unlocked && galSnap.data()?.delivered) {
          await galRef.update({ unlocked: false });
          // If they already paid the previous total, they only owe the difference
          if (prev.balancePaid || prev.paidInFull) {
            update.remainingBalance = Math.round((newTotal - prevTotal) * 100) / 100;
            update.balancePaid = false;
            update.paidInFull = false;
          }
        }
      } catch (e) {
        console.error("[booking/PATCH] gallery re-lock failed (non-fatal):", e?.message);
      }
    }
  }

  // Late-reschedule fee → actually charge it: add to the total AND the balance
  // due so the client owes it. (Previously rescheduleFee was stored but never
  // affected what the client owed.) Applied server-side so it works for any
  // editor and can't be bypassed. Waived fees add nothing.
  let appliedReschedFee = 0;
  if (update.rescheduleFee !== undefined && Number(update.rescheduleFee) > 0 && !update.rescheduleFeeWaived) {
    appliedReschedFee = Number(update.rescheduleFee);
    update.totalPrice       = Math.round(((Number(prev.totalPrice) || 0) + appliedReschedFee) * 100) / 100;
    update.remainingBalance = Math.round(((Number(prev.remainingBalance) || 0) + appliedReschedFee) * 100) / 100;
    // A previously fully-paid booking now has the fee outstanding.
    if (prev.paidInFull || prev.balancePaid) { update.paidInFull = false; update.balancePaid = false; }
  }

  // "Set appointment time" IS confirming the schedule. When an editor sets a
  // concrete shoot date + specific time through the booking editor, clear any
  // pending "Schedule approval required" state so the dashboard panel and the
  // actual appointment agree (previously only the dedicated confirm-schedule
  // path set this, leaving the panel stuck even after a time was set).
  {
    const settingSchedule = update.shootDate !== undefined || update.shootTime !== undefined;
    const resolvedDate = update.shootDate ?? prev.shootDate;
    const resolvedTime = update.shootTime ?? prev.shootTime;
    const concreteTime = typeof resolvedTime === "string" && /^\d{1,2}:\d{2}$/.test(resolvedTime);
    const notEnding = update.status !== "cancelled" && update.workflowStatus !== "postponed";
    if (settingSchedule && resolvedDate && concreteTime && notEnding && prev.scheduleApprovalStatus !== "confirmed") {
      update.scheduleApprovalStatus = "confirmed";
      update.scheduleConfirmedAt = new Date();
      if (ctx.uid) update.scheduleConfirmedBy = ctx.uid;
    }
  }

  await bookingRef.update(update);

  const isCancelling = update.status === "cancelled" && prev.status !== "cancelled";
  const isPostponing = update.workflowStatus === "postponed" && prev.workflowStatus !== "postponed";

  // Cancel / postpone → remove the calendar event, log it, and notify the
  // photographer + client. (Handled before the reschedule block so clearing the
  // date doesn't also fire a "rescheduled" notice.)
  if (isCancelling || isPostponing) {
    import("@/lib/pushGcal").then((m) => m.deleteBookingGcalEvent(ctx.tenantId, params.id)).catch(() => {});
    const verb = isCancelling ? "cancelled" : "postponed";
    import("@/lib/activityLog").then((m) => m.logBookingActivity(ctx.tenantId, params.id, {
      type:    verb === "cancelled" ? "cancelled" : "postponed",
      title:   `Booking ${verb} by ${ctx.actorName}`,
      message: `${ctx.actorName} ${verb} the shoot at ${prev.fullAddress || prev.address || "the property"}.${isPostponing ? " Awaiting a new date." : ""}`,
    })).catch(() => {});
    if (process.env.RESEND_API_KEY) {
      try {
        const tenant = await getTenantById(ctx.tenantId);
        const postponed = isPostponing;
        const { sendBookingCancelled } = await import("@/lib/email");
        if (body.notifyClientOnCancel !== false && prev.clientEmail) {
          await sendBookingCancelled({ booking: prev, tenant, to: prev.clientEmail, recipientName: prev.clientName, postponed }).catch((e) => console.error("[booking/PATCH] client cancel email failed:", e?.message));
        }
        if (prev.photographerEmail) {
          await sendBookingCancelled({ booking: prev, tenant, to: prev.photographerEmail, recipientName: prev.photographerName, postponed }).catch((e) => console.error("[booking/PATCH] photographer cancel email failed:", e?.message));
        }
      } catch (e) { console.error("[booking/PATCH] cancel/postpone notify error:", e?.message); }
    }
  }

  // Schedule change → record it on the activity log (who + old→new) AND re-push
  // the Google Calendar event so its time stays correct. Runs for ANY editor
  // (owner or team member), regardless of whether a client notice was sent.
  // Silent repair of legacy bookings whose first appointment never populated the
  // primary date (it lived in additionalAppointments instead → "Appt 1: Not
  // set"). The client promotes the first additional appointment into the primary
  // slot; we must NOT email "rescheduled" or log a reschedule for that — the
  // appointment isn't moving, it's just being relabeled. The calendar is still
  // re-synced below so the promoted appointment's event is reconciled cleanly.
  const silentNormalize = body.normalizeAppointments === true;
  const dateChanged = update.shootDate !== undefined && update.shootDate !== prev.shootDate;
  const timeChanged = update.shootTime !== undefined && update.shootTime !== prev.shootTime;
  if ((dateChanged || timeChanged) && !isCancelling && !isPostponing && !silentNormalize) {
    const fmtWhen = (dt, tm) => {
      if (!dt) return "unscheduled";
      const d = new Date(`${String(dt).split("T")[0]}T12:00:00`);
      const dl = isNaN(d) ? dt : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
      const t = fmtTime12(tm);
      return t ? `${dl} at ${t}` : dl;
    };
    const fromWhen = fmtWhen(prev.shootDate, prev.shootTime);
    const toWhen   = fmtWhen(update.shootDate ?? prev.shootDate, update.shootTime ?? prev.shootTime);
    const feeNote  = appliedReschedFee > 0 ? ` A late-reschedule fee of $${appliedReschedFee.toLocaleString()} was added to the balance.` : (update.rescheduleFeeWaived ? " The late-reschedule fee was waived." : "");
    import("@/lib/activityLog").then((m) => m.logBookingActivity(ctx.tenantId, params.id, {
      type:    "reschedule",
      title:   `Rescheduled to ${toWhen} by ${ctx.actorName}${appliedReschedFee > 0 ? ` (+$${appliedReschedFee.toLocaleString()} late fee)` : ""}`,
      message: `${ctx.actorName} changed the shoot from ${fromWhen} to ${toWhen}.${feeNote}`,
    })).catch(() => {});
    // Keep the assigned photographer's calendar current on EVERY reschedule —
    // independent of the client-notify checkbox. Two paths, same as a new
    // booking: (1) push to their Google Calendar if they granted write access,
    // and (2) always email them an updating .ics they can add with one tap.
    if (prev.photographerId) {
      import("@/lib/pushGcal").then((m) => m.pushBookingToGcal(ctx.tenantId, params.id)).catch((e) => console.error("[booking/PATCH] gcal re-push failed:", e?.message));
    }
    const photogEmail = update.photographerEmail || prev.photographerEmail;
    // Skip if the photographer was just newly assigned (the assignment email
    // below already includes the .ics).
    const photographerUnchanged = !(update.photographerEmail && update.photographerEmail !== prev.photographerEmail);
    if (photogEmail && photographerUnchanged && process.env.RESEND_API_KEY) {
      try {
        const tenant  = await getTenantById(ctx.tenantId);
        const addr    = update.fullAddress || prev.fullAddress || prev.address || "Property";
        const sDate   = String(update.shootDate ?? prev.shootDate ?? "").split("T")[0];
        const sTime   = update.shootTime ?? prev.shootTime;
        const whenTxt = fmtAppointment(sDate, sTime) || "";

        // What's being shot, so the photographer knows what to bring/do.
        let svcNames = [];
        try {
          const { getTenantCatalog } = await import("@/lib/tenants");
          const { resolveBookingServiceNames } = await import("@/lib/bookingServices");
          svcNames = resolveBookingServiceNames({ ...prev, ...update }, await getTenantCatalog(ctx.tenantId));
        } catch {}
        const svcTxt = svcNames.join(", ");

        const { buildBookingIcs } = await import("@/lib/ics");
        const uid = prev.icsUid || `booking-${params.id}@kyoriaos.com`;
        const seq = (Number(prev.icsSequence) || 0) + 1;
        await bookingRef.update({ icsUid: uid, icsSequence: seq });
        const ics = buildBookingIcs({ booking: { ...prev, ...update }, tenant, shootDate: sDate, shootTime: sTime, uid, sequence: seq, method: "PUBLISH", description: `${whenTxt}\\nClient: ${prev.clientName || ""}${prev.clientPhone ? ` (${prev.clientPhone})` : ""}${svcTxt ? `\\nServices: ${svcTxt}` : ""}` });

        // Shared redesigned template — photographer audience (no pricing), 12-hour time.
        await sendBookingRescheduled({
          booking: { ...prev, ...update }, tenant, shootDate: sDate, shootTime: sTime,
          to: photogEmail, recipientName: update.photographerName || prev.photographerName || "",
          audience: "photographer", icsContent: ics, icsMethod: "PUBLISH",
          extraRows: svcTxt ? [{ label: "Services", value: svcTxt }] : [],
        });
      } catch (e) { console.error("[booking/PATCH] photographer reschedule email error:", e?.message); }
    }
  }

  // Silent appointment repair → still reconcile the calendar so the promoted
  // appointment's event moves from "additional" to the primary slot (and any
  // stale additional event is cleaned up) without emailing anyone.
  if (silentNormalize && (prev.photographerId || update.photographerId)) {
    import("@/lib/pushGcal").then((m) => m.pushBookingToGcal(ctx.tenantId, params.id))
      .catch((e) => console.error("[booking/PATCH] gcal normalize re-push failed:", e?.message));
  }

  // Keep the photographer's calendar in sync when the extra appointments change
  // OR a photographer is newly assigned/changed after booking. The reschedule
  // block above already re-pushes on a main date/time change, so guard against a
  // double push here.
  const apptsChanged = update.additionalAppointments !== undefined &&
    JSON.stringify(update.additionalAppointments) !== JSON.stringify(prev.additionalAppointments || []);
  const photographerAssigned = update.photographerId !== undefined &&
    update.photographerId && update.photographerId !== prev.photographerId;
  if ((apptsChanged || photographerAssigned) && !isCancelling && !isPostponing && !(dateChanged || timeChanged)) {
    const pid = update.photographerId ?? prev.photographerId;
    if (pid) {
      import("@/lib/pushGcal").then((m) => m.pushBookingToGcal(ctx.tenantId, params.id))
        .catch((e) => console.error("[booking/PATCH] gcal re-push failed:", e?.message));
    }
  }

  // Secondary/twilight appointment ADDED or rescheduled → email the assigned
  // photographer AND every agent on the order, each with a per-appointment .ics
  // (stable UID keyed to the appointment id, so a later change updates the same
  // calendar event instead of creating a duplicate). Previously an extra
  // appointment notified no one. Skipped when the client asked to stay quiet
  // (body.notifyAppointment === false).
  if (apptsChanged && !isCancelling && !isPostponing && process.env.RESEND_API_KEY && body.notifyAppointment !== false) {
    const added = changedAppointments(update.additionalAppointments, prev.additionalAppointments);
    if (added.length) {
      try {
        const tenant = await getTenantById(ctx.tenantId);
        if (tenant) {
          const { sendBookingRescheduled } = await import("@/lib/email");
          const { buildBookingIcs } = await import("@/lib/ics");
          const { getTenantCatalog } = await import("@/lib/tenants");
          const { resolveBookingServiceNames } = await import("@/lib/bookingServices");

          let svcNames = [];
          try { svcNames = resolveBookingServiceNames({ ...prev, ...update }, await getTenantCatalog(ctx.tenantId)); } catch {}
          const svcTxt = svcNames.join(", ");

          const prevById = new Map((prev.additionalAppointments || []).filter((p) => p && p.id).map((p) => [p.id, p]));
          const clientRecipients = [
            { email: prev.clientEmail, name: prev.clientName },
            ...sanitizeAdditionalClients(prev.additionalClients)
              .filter((a) => a.email !== (prev.clientEmail || "").toLowerCase().trim())
              .map((a) => ({ email: a.email, name: a.name })),
          ].filter((r) => r.email);

          for (const appt of added) {
            const isNew = !(appt.id && prevById.has(appt.id));
            const apptBooking = { ...prev, ...update, shootDate: appt.date, shootTime: appt.time };
            const uid = appointmentIcsUid(params.id, appt.id);

            // Photographer copy (no pricing), PUBLISH invite.
            const photogEmail = update.photographerEmail || prev.photographerEmail;
            if (photogEmail) {
              try {
                const ics = buildBookingIcs({
                  booking: apptBooking, tenant, shootDate: appt.date, shootTime: appt.time,
                  uid, sequence: 1, method: "PUBLISH",
                  description: `${appt.label || "Additional appointment"}\\nClient: ${prev.clientName || ""}${svcTxt ? `\\nServices: ${svcTxt}` : ""}`,
                });
                await sendBookingRescheduled({
                  booking: apptBooking, tenant, shootDate: appt.date, shootTime: appt.time,
                  to: photogEmail, recipientName: update.photographerName || prev.photographerName || "",
                  audience: "photographer", initialSchedule: isNew,
                  icsContent: ics, icsMethod: "PUBLISH",
                  extraRows: [
                    appt.label ? { label: "Appointment", value: appt.label } : null,
                    svcTxt ? { label: "Services", value: svcTxt } : null,
                  ].filter(Boolean),
                });
              } catch (e) { console.error("[booking/PATCH] appt photographer notify failed:", e?.message); }
            }

            // Agent/client copies (RSVP attendee so their event updates in place).
            for (const r of clientRecipients) {
              try {
                const ics = buildBookingIcs({
                  booking: apptBooking, tenant, shootDate: appt.date, shootTime: appt.time,
                  uid, sequence: 1, method: "REQUEST", attendeeEmail: r.email, attendeeName: r.name,
                });
                await sendBookingRescheduled({
                  booking: apptBooking, tenant, shootDate: appt.date, shootTime: appt.time,
                  to: r.email, recipientName: r.name, audience: "client", initialSchedule: isNew,
                  icsContent: ics, icsMethod: "REQUEST",
                  extraRows: appt.label ? [{ label: "Appointment", value: appt.label }] : [],
                });
              } catch (e) { console.error(`[booking/PATCH] appt client notify to ${r.email} failed:`, e?.message); }
            }
          }
        }
      } catch (e) { console.error("[booking/PATCH] secondary-appointment notify error:", e?.message); }
    }
  }

  // Manual payment recorded from the dashboard — log it to the listing's
  // activity (idempotent key on booking + amount, so a retried request
  // doesn't duplicate but a corrected amount creates a new entry).
  if (update.offlinePaymentAmount !== undefined &&
      Number(update.offlinePaymentAmount) > 0 &&
      Number(update.offlinePaymentAmount) !== Number(prev.offlinePaymentAmount || 0)) {
    const cents = Math.round(Number(update.offlinePaymentAmount) * 100);
    import("@/lib/activityLog").then((m) => m.logPaymentActivity(ctx.tenantId, params.id, {
      paymentType: "manual",
      payerName:  prev.clientName  || null,
      payerEmail: prev.clientEmail || null,
      grossCents: cents,
      feeCents:   0, // recorded outside Stripe — no platform fee
      method:     update.offlinePaymentMethod || prev.offlinePaymentMethod || "manual",
      note:       update.offlinePaymentNote ?? prev.offlinePaymentNote ?? null,
      source:     "dashboard (recorded manually)",
      address:    prev.fullAddress || prev.address || null,
      idKey:      `manual_${params.id}_${cents}`,
    })).catch(() => {});
  }

  // Send photographer notification when photographer is newly assigned or changed.
  // Uses the shared redesigned template (lib/email.sendPhotographerAssignment) so
  // the look matches every other transactional email and pricing stays gated.
  const newPhotographerEmail = update.photographerEmail;
  if (newPhotographerEmail && newPhotographerEmail !== prev.photographerEmail) {
    const resendKey = process.env.RESEND_API_KEY;
    if (resendKey) {
      try {
        const tenant = await getTenantById(ctx.tenantId);
        if (tenant) {
          let merged       = { ...prev, ...update };
          const shootDate  = update.shootDate || prev.shootDate;
          const shootTime  = update.shootTime || prev.shootTime;

          const { getAppUrl } = await import("@/lib/appUrl");
          const shootUrl = `${getAppUrl()}/photographer/shoots/${params.id}`;

          // Resolve the COMPLETE set of display fields (package/service/add-on
          // names + canonical de-duplicated address) from the saved booking so
          // the photographer email and calendar invite never show blank rows or
          // a duplicated city. Pricing fields are passed through untouched and
          // stay subject to canViewPricing gating inside the renderer.
          try {
            const { getTenantCatalog, getTenantForm } = await import("@/lib/tenants");
            const { normalizeBookingForEmail } = await import("@/lib/normalizeBookingForEmail");
            const [cat, form] = await Promise.all([
              getTenantCatalog(ctx.tenantId),
              merged.formSlug ? getTenantForm(ctx.tenantId, merged.formSlug).catch(() => null) : null,
            ]);
            merged = normalizeBookingForEmail(merged, cat, form?.customFields || null);
          } catch (e) { console.error("[email] assignment normalize failed:", e?.message); }
          const svcNames = Array.isArray(merged.serviceNames) ? merged.serviceNames : [];

          // Property-timezone-anchored calendar invite so the photographer gets
          // the event (with access notes / gate code in the description) even
          // without connecting Google.
          let icsAttachment = null;
          try {
            const { buildBookingIcs } = await import("@/lib/ics");
            const uid = prev.icsUid || `booking-${params.id}@kyoriaos.com`;
            const dateLabel = shootDate ? new Date(String(shootDate).split("T")[0] + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "";
            const duration  = Number(prev.shootDuration) > 0 ? Number(prev.shootDuration) : null;
            const svcTxt    = svcNames.join(", ");
            const ics = buildBookingIcs({
              booking: merged, tenant,
              shootDate: String(shootDate || "").split("T")[0], shootTime,
              uid, sequence: (Number(prev.icsSequence) || 0) + 1, method: "PUBLISH",
              description: `${dateLabel}${fmtTime12(shootTime) ? ` at ${fmtTime12(shootTime)}` : ""}\\nClient: ${merged.clientName || ""}${merged.clientPhone ? ` (${merged.clientPhone})` : ""}${duration ? `\\nDuration: ${duration} min` : ""}${svcTxt ? `\\nServices: ${svcTxt}` : ""}${merged.notes ? `\\nNotes: ${merged.notes}` : ""}`,
            });
            icsAttachment = { filename: "shoot.ics", content: Buffer.from(ics).toString("base64"), contentType: 'text/calendar; method=PUBLISH; name="shoot.ics"' };
          } catch (e) { console.error("[email] assignment ICS build failed:", e?.message); }

          await sendPhotographerAssignment({
            booking: { ...merged, id: params.id, serviceNames: svcNames },
            tenant,
            photographerEmail: newPhotographerEmail,
            photographerName: update.photographerName || prev.photographerName || "",
            shootDate, shootTime, shootUrl, icsAttachment,
          });
          console.log("[email] photographer assignment sent to", newPhotographerEmail);
        }
      } catch (e) {
        console.error("[email] photographer assignment error (non-fatal):", e?.message);
      }
    }
  }

  // Send a booking-update email to the client when the editor requested it.
  if (body.sendNotification === true) {
    const resendKey = process.env.RESEND_API_KEY;
    const clientEmail = update.clientEmail || prev.clientEmail;
    if (resendKey && clientEmail) {
      try {
        const tenant = await getTenantById(ctx.tenantId);
        if (tenant) {
          const merged    = { ...prev, ...update };
          const shootDate = update.shootDate ?? prev.shootDate;
          const shootTime = update.shootTime ?? prev.shootTime;
          const { sendBookingUpdated } = await import("@/lib/email");
          const sendUpdate = (to, name) =>
            sendBookingUpdated({ booking: merged, tenant, to, recipientName: name, shootDate, shootTime })
              .then(() => console.log("[email] client booking-update sent to", to))
              .catch((e) => console.error("[email] client booking-update FAILED:", e?.message));

          // Every agent on the order (primary + additional) is notified.
          const effectiveAdditional = sanitizeAdditionalClients(
            update.additionalClients ?? prev.additionalClients
          ).filter((a) => a.email !== clientEmail.toLowerCase().trim());
          await Promise.all([
            sendUpdate(clientEmail, update.clientName || prev.clientName),
            ...effectiveAdditional.map((ac) => sendUpdate(ac.email, ac.name)),
          ]);
        }
      } catch (e) {
        console.error("[email] client booking-update error (non-fatal):", e?.message);
      }
    }
  }

  return Response.json({ ok: true });
}
