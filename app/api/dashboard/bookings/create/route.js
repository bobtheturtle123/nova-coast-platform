import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { getTenantById } from "@/lib/tenants";
import { sendBookingCreatedNotifications, generateCalendarICS } from "@/lib/email";
import { sendAgreementForSigning } from "@/lib/agreement";
import { sendAgentPortalEmail } from "@/lib/sendAgentPortal";
import { sendBookingConfirmedSms } from "@/lib/sms";
import { tenantHasActivePlan, paymentRequired } from "@/lib/requireSubscription";
import { calculateDeposit } from "@/lib/catalogUtils";
import { validatePromo } from "@/lib/promo";
import { sanitizeAdditionalClients, buildClientEmails } from "@/lib/bookingContacts";
import { formatFullAddress } from "@/lib/address";

async function getAuthContext(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { uid: decoded.uid, tenantId: decoded.tenantId };
  } catch { return null; }
}

export async function POST(req) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (!(await tenantHasActivePlan(ctx.tenantId))) return paymentRequired();

    const {
      clientName, clientEmail, clientPhone = "",
      address, unit = "", city = "", state = "CA", zip = "",
      sqft = "",
      preferredDate = "", preferredTime = "",
      notes = "", totalPrice = 0, depositPaid = false,
      status = "confirmed", source = "manual",
      packageId = null, serviceIds = [], addonIds = [], retainerIds = [], customLineItems = [],
      photographerId = null, photographerEmail = "", photographerName = "", photographerPhone = "",
      shootDate = "", shootTime = "",
      additionalAppointments = [],
      additionalPhotographers = [],
      additionalClients: additionalClientsRaw = [],
      sendNotification = true,
      sendAgreementEmail = false,
      zoneId = null,
      promoCode = null, promoId = null,
      qcId = null, qcName = "", qcEmail = "",
    } = await req.json();

    if (!clientName || !clientEmail || !address) {
      return Response.json({ error: "Client name, email, and address are required." }, { status: 400 });
    }

    const bookingId  = adminDb.collection("tmp").doc().id;
    const tenantRef  = adminDb.collection("tenants").doc(ctx.tenantId);
    const bookingRef = tenantRef.collection("bookings").doc(bookingId);

    const tenantSnap   = await tenantRef.get();
    const tenantData   = tenantSnap.data() || {};
    if (tenantData.subscriptionStatus === "canceled") {
      return Response.json({ error: "Your subscription has ended. Reactivate to create new bookings." }, { status: 403 });
    }
    const autoConvert  = tenantData.bookingConfig?.autoConvertToListing === true;

    // QC assignment: in "assign" mode a QC must be chosen for every booking so
    // that QC can see (and be notified about) the listing. Owners/admins may
    // still leave it unassigned; such bookings remain visible only to them.
    const qcMode = tenantData.bookingConfig?.qcMode === "assign" ? "assign" : "notify_all";
    const assignedQc = qcId
      ? { qcId: String(qcId), qcName: String(qcName || "").slice(0, 120), qcEmail: String(qcEmail || "").toLowerCase().slice(0, 160) }
      : { qcId: null, qcName: null, qcEmail: null };

    const fullAddress = formatFullAddress({ address, unit, city, state, zip });

    // ── Promo code — re-validate server-side; never trust a client discount ──
    // The form sends totalPrice as the pre-discount subtotal; we compute the
    // discount here and charge subtotal − discount. Usage is counted only if a
    // promo actually applies. `promoRef` is captured so we can increment it.
    const subtotal = Number(totalPrice) || 0;
    let promoDiscount = 0;
    let appliedPromoCode = null;
    let appliedPromoId = null;
    let promoRef = null;
    if (promoCode || promoId) {
      try {
        const promosRef = tenantRef.collection("promoCodes");
        const normalized = String(promoCode || "").trim().toUpperCase();
        const doc = promoId
          ? await promosRef.doc(promoId).get()
          : (await promosRef.where("code", "==", normalized).limit(1).get()).docs[0];
        if (doc?.exists) {
          const result = validatePromo(doc.data(), subtotal);
          if (result.ok && result.discount > 0) {
            promoDiscount    = result.discount;
            appliedPromoCode = doc.data().code;
            appliedPromoId   = doc.id;
            promoRef         = doc.ref;
          }
        }
      } catch (e) {
        console.error("[booking/create] promo validation failed:", e?.message);
      }
    }

    // finalPrice (discounted) drives deposit + balance so the charge reflects
    // the promo. totalPrice is stored PRE-discount with promoDiscount separate —
    // the convention reports/invoice/detail all rely on (totalPrice − discount).
    const finalPrice = Math.max(0, subtotal - promoDiscount);

    // Calculate deposit from the tenant's deposit config (percent / fixed / none).
    // Honors "no deposit" — previously this fell back to 50% whenever
    // depositPercent was unset (which is exactly the case for "none").
    const depositConfig = tenantData.bookingConfig?.deposit
      || (tenantData.bookingConfig?.depositPercent != null
        ? { type: "percent", value: tenantData.bookingConfig.depositPercent }
        : undefined);
    const calculatedDeposit = finalPrice > 0 ? calculateDeposit(finalPrice, depositConfig) : 0;
    const isDepositPaid = Boolean(depositPaid);
    const remainingBalance = isDepositPaid
      ? Math.max(0, finalPrice - calculatedDeposit)
      : finalPrice;
    const isBalancePaid = isDepositPaid && remainingBalance === 0;

    const normalizedEmail = clientEmail?.toLowerCase().trim() || "";

    // Additional agents on this same order. Each gets full co-client treatment:
    // stored on the booking, upserted as a customer, and emailed the booking
    // confirmation + their own agent-portal link below. `clientEmails` lets the
    // agent portal find this booking for any agent via one array-contains query.
    const additionalClients = sanitizeAdditionalClients(additionalClientsRaw)
      .filter((a) => a.email !== normalizedEmail); // never duplicate the primary
    const clientEmails = buildClientEmails(normalizedEmail, additionalClients);

    const bookingData = {
      id:              bookingId,
      tenantId:        ctx.tenantId,
      clientName,
      clientEmail:     normalizedEmail,
      clientPhone,
      additionalClients,
      clientEmails,
      address,
      unit:            unit || null,
      city,
      state,
      zip,
      sqft:            sqft ? Number(sqft) : null,
      fullAddress,
      preferredDate,
      preferredTime,
      notes,
      totalPrice:      subtotal,
      promoCode:       appliedPromoCode,
      promoId:         appliedPromoId,
      promoDiscount,
      depositAmount:   calculatedDeposit,
      depositPaid:     isDepositPaid,
      balancePaid:     isBalancePaid,
      paidInFull:      isDepositPaid && isBalancePaid,
      remainingBalance,
      status,
      source,
      packageId:       packageId || null,
      serviceIds:      serviceIds || [],
      addonIds:        addonIds || [],
      retainerIds:     retainerIds || [],
      customLineItems: customLineItems || [],
      photographerId:          photographerId          || null,
      photographerEmail:       photographerEmail       || null,
      photographerName:        photographerName        || null,
      photographerPhone:       photographerPhone       || null,
      additionalPhotographers: additionalPhotographers || [],
      shootDate:               shootDate               || null,
      shootTime:              shootTime              || null,
      additionalAppointments: additionalAppointments || [],
      qcId:            assignedQc.qcId,
      qcName:          assignedQc.qcName,
      qcEmail:         assignedQc.qcEmail,
      createdAt:       new Date(),
      createdBy:       ctx.uid,
      stripeDepositIntentId:  null,
      stripeBalanceIntentId:  null,
      galleryId:       null,
      isListing:       autoConvert,
      zoneId:          zoneId || null,
    };

    await bookingRef.set(bookingData);

    // Count the promo usage now that the booking exists (best-effort).
    if (promoRef) {
      promoRef.update({ usageCount: FieldValue.increment(1) })
        .catch((e) => console.error("[booking/create] promo usage increment failed:", e?.message));
    }

    // Outbound webhook for manual/phone bookings — same "booking.created" event
    // as the public page, tagged source "manual" so receivers can tell them apart.
    // Fire-and-forget; no-ops when the tenant has no webhooks configured.
    await (async () => {
      try {
        const { dispatchZapier, bookingWebhookData } = await import("@/lib/zapier");
        await dispatchZapier({ id: ctx.tenantId, ...tenantData }, "booking.created",
          bookingWebhookData({ ...bookingData, source: source || "manual", subtotal, netTotal: finalPrice }));
      } catch (e) { console.error("[booking/create] webhook dispatch failed:", e?.message); }
    })();

    // Push to the assigned photographer's Google Calendar (main + any additional
    // appointments). Fire-and-forget — never block booking creation on it, and
    // it no-ops cleanly when no photographer is assigned or Calendar isn't linked.
    if (bookingData.photographerId) {
      import("@/lib/pushGcal")
        .then((m) => m.pushBookingToGcal(ctx.tenantId, bookingId))
        .catch((e) => console.error("[booking/create] gcal push failed:", e?.message));
    }

    // Notify any team members opted into new-order alerts (e.g. a QC manager),
    // independent of the client-confirmation toggle. Fire-and-forget.
    (async () => {
      try {
        const { notifyTeamOfNewBooking } = await import("@/lib/notifyTeam");
        await notifyTeamOfNewBooking(ctx.tenantId, bookingData, await getTenantById(ctx.tenantId));
      } catch (e) { console.error("[booking/create] team notify failed:", e?.message); }
    })();

    // Upsert customer record
    if (normalizedEmail) {
      const agentKey = Buffer.from(normalizedEmail).toString("base64").replace(/[+/=]/g, "");
      const agentRef = tenantRef.collection("agents").doc(agentKey);
      const agentSnap = await agentRef.get();
      if (!agentSnap.exists) {
        await agentRef.set({
          id: agentKey,
          name: clientName,
          email: normalizedEmail,
          phone: clientPhone,
          totalOrders: 1,
          totalSpent:  finalPrice,
          lastOrderAt: new Date(),
          createdAt:   new Date(),
        });
      } else {
        const prev = agentSnap.data();
        await agentRef.update({
          totalOrders: (prev.totalOrders || 0) + 1,
          totalSpent:  (prev.totalSpent  || 0) + finalPrice,
          lastOrderAt: new Date(),
          name:  clientName,
          phone: clientPhone || prev.phone,
        });
      }
    }

    // Upsert each additional agent as a customer too, so they get an agent-portal
    // token and show up in the customer list. Order revenue stays attributed to
    // the primary buyer (no totalSpent added here) to avoid double-counting.
    for (const ac of additionalClients) {
      const key = Buffer.from(ac.email).toString("base64").replace(/[+/=]/g, "");
      const ref = tenantRef.collection("agents").doc(key);
      const snap = await ref.get();
      if (!snap.exists) {
        await ref.set({
          id: key, name: ac.name, email: ac.email, phone: ac.phone,
          totalOrders: 1, totalSpent: 0, lastOrderAt: new Date(), createdAt: new Date(),
        });
      } else {
        const prev = snap.data();
        await ref.update({
          totalOrders: (prev.totalOrders || 0) + 1,
          lastOrderAt: new Date(),
          name:  ac.name  || prev.name,
          phone: ac.phone || prev.phone,
        });
      }
    }

    // Send notifications (fire-and-forget — don't fail the booking if email fails)
    if (sendNotification !== false) {
      console.log(`[booking] notifications triggered for bookingId=${bookingId} clientEmail=${clientEmail}`);
      try {
        const [tenant, adminRecord] = await Promise.all([
          getTenantById(ctx.tenantId),
          adminAuth.getUser(ctx.uid),
        ]);
        if (tenant) {
          const resendKey = process.env.RESEND_API_KEY;

          // ── Email notifications ─────────────────────────────────────────────
          if (!resendKey) {
            console.warn("[email] RESEND_API_KEY not set — email notifications skipped");
          } else {
            const { Resend } = await import("resend");
            const resend = new Resend(resendKey);
            const primary   = tenant.branding?.primaryColor || "#3486cf";
            // Client-facing: use the studio's name, never "KyoriaOS".
            const bizName   = tenant.branding?.businessName || tenant.businessName || "Your Photographer";
            const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
            const from      = `${bizName} <${fromEmail}>`;
            const adminEmail = tenant.email || adminRecord?.email || null;
            // Mail goes out from a shared no-reply address whose replies are NOT
            // forwarded to the tenant, so client copy must point to the studio's
            // real contact rather than telling people to "reply to this email".
            const contactEmail = tenant.branding?.email || tenant.email || adminRecord?.email || "";
            const contactPhone = tenant.branding?.phone || tenant.phone || "";
            const contactBits  = [contactEmail, contactPhone].filter(Boolean);
            const clientContact = contactBits.length
              ? `Questions? Contact ${bizName} at ${contactBits.join(" or ")}.`
              : `Questions? Contact ${bizName}.`;

            // Build .ics attachment FIRST so it's available when pushing client email below
            function to24h(t) {
              if (!t) return null;
              const ampmMatch = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
              if (ampmMatch) {
                let h = parseInt(ampmMatch[1], 10);
                const m = ampmMatch[2];
                const period = ampmMatch[3].toUpperCase();
                if (period === "PM" && h !== 12) h += 12;
                if (period === "AM" && h === 12) h = 0;
                return `${String(h).padStart(2, "0")}:${m}`;
              }
              return t;
            }
            // Every appointment on this booking — the main shoot plus any extras —
            // gets a line in the "Scheduled" section and its own .ics, so the client
            // and photographer are notified of ALL of them, not just the first.
            const allAppointments = [
              { date: shootDate || preferredDate, time: shootTime || preferredTime },
              ...(Array.isArray(additionalAppointments) ? additionalAppointments : []),
            ].filter((a) => a?.date);
            const isVague = (t) => ["flexible", "morning", "afternoon"].includes(t);
            const fmtAppt = (a) => {
              const dLabel = new Date(a.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
              if (a.time && isVague(a.time)) return `${dLabel} (${a.time})`;
              const t24 = to24h(a.time);
              if (!t24) return dLabel;
              const [h, m] = t24.split(":");
              const hn = Number(h);
              return `${dLabel} at ${hn % 12 || 12}:${m} ${hn >= 12 ? "PM" : "AM"}`;
            };
            const multiAppt = allAppointments.length > 1;
            const scheduleHtml = allAppointments.length
              ? allAppointments.map((a, i) => `<div style="font-weight:500${i ? ";margin-top:4px" : ""}">${multiAppt ? `${i + 1}. ` : ""}${fmtAppt(a)}</div>`).join("")
              : "";

            const icsAttachment = [];
            allAppointments.forEach((a, i) => {
              const t24 = to24h(a.time);
              if (!t24 || isVague(a.time)) return; // skip vague/no-time appts (no calendar slot)
              const icsContent = generateCalendarICS({
                summary:         `Photo Shoot — ${fullAddress}${multiAppt ? ` (${i + 1} of ${allAppointments.length})` : ""}`,
                description:     `Client: ${clientName}\nProperty: ${fullAddress}${notes ? `\nNotes: ${notes}` : ""}`,
                location:        fullAddress,
                startISO:        `${a.date}T${t24}:00`,
                durationMinutes: 120,
              });
              if (icsContent) icsAttachment.push({ filename: multiAppt ? `shoot-${i + 1}.ics` : "shoot-appointment.ics", content: Buffer.from(icsContent).toString("base64") });
            });

            const sends = [];

            const bookingHtml = (heading, intro, extra = "") => `
              <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:40px 20px">
                <h2 style="color:${primary};font-family:Georgia,serif;margin:0 0 12px">${heading}</h2>
                <p style="color:#555;margin:0 0 20px">${intro}</p>
                <table style="width:100%;border-collapse:collapse;margin-bottom:20px">
                  <tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;font-size:13px;width:36%">Property</td>
                      <td style="padding:8px 0;border-bottom:1px solid #eee;font-weight:500">${fullAddress}</td></tr>
                  <tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Client</td>
                      <td style="padding:8px 0;border-bottom:1px solid #eee">${clientName}${clientPhone ? ` · ${clientPhone}` : ""}</td></tr>
                  ${scheduleHtml ? `<tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">${multiAppt ? "Appointments" : "Scheduled"}</td>
                      <td style="padding:8px 0;border-bottom:1px solid #eee">${scheduleHtml}</td></tr>` : ""}
                  ${notes ? `<tr><td style="padding:8px 0;color:#888;font-size:13px">Notes</td>
                      <td style="padding:8px 0;font-style:italic;color:#666">${notes}</td></tr>` : ""}
                </table>
                ${extra}
                <p style="color:#ccc;font-size:11px">${bizName}</p>
              </div>`;

            // Client confirmation (with ICS if date/time set)
            if (clientEmail) {
              sends.push(
                resend.emails.send({
                  from, to: [clientEmail],
                  subject: `Booking confirmed — ${fullAddress}`,
                  html: bookingHtml(
                    "Booking Confirmed",
                    `Hi ${clientName}, your booking for <strong>${fullAddress}</strong> has been created.`,
                    `<p style="color:#888;font-size:12px;margin:0">${clientContact}</p>`
                  ),
                  ...(icsAttachment.length ? { attachments: icsAttachment } : {}),
                }).then(() => console.log("[email] client confirmation sent to", clientEmail))
                  .catch((e) => console.error("[email] client confirmation FAILED:", e?.message || e))
              );
            }

            // Same confirmation to each additional agent on the order.
            for (const ac of additionalClients) {
              sends.push(
                resend.emails.send({
                  from, to: [ac.email],
                  subject: `Booking confirmed — ${fullAddress}`,
                  html: bookingHtml(
                    "Booking Confirmed",
                    `Hi ${ac.name || "there"}, the booking for <strong>${fullAddress}</strong> has been created.`,
                    `<p style="color:#888;font-size:12px;margin:0">${clientContact}</p>`
                  ),
                  ...(icsAttachment.length ? { attachments: icsAttachment } : {}),
                }).then(() => console.log("[email] client confirmation sent to", ac.email))
                  .catch((e) => console.error("[email] client confirmation FAILED:", e?.message || e))
              );
            }

            // Admin notification
            if (adminEmail) {
              sends.push(
                resend.emails.send({
                  from, to: [adminEmail],
                  subject: `New booking — ${fullAddress}`,
                  html: bookingHtml("New Booking Created", `${clientName} · ${clientEmail}${clientPhone ? ` · ${clientPhone}` : ""}`),
                }).then(() => console.log("[email] admin notification sent to", adminEmail))
                  .catch((e) => console.error("[email] admin notification FAILED:", e?.message || e))
              );
            }

            // Photographer assignment emails
            const sendToPhotographer = (pEmail, pName) => {
              if (!pEmail) return;
              sends.push(
                resend.emails.send({
                  from,
                  to: [pEmail],
                  subject: `New shoot assigned to you — ${fullAddress}`,
                  html: bookingHtml("New Shoot Assigned", `Hi ${pName || "there"},`, `<p style="color:#888;font-size:12px">A calendar invite is attached.</p>`),
                  ...(icsAttachment.length ? { attachments: icsAttachment } : {}),
                }).then(() => console.log("[email] photographer assignment sent to", pEmail))
                  .catch((e) => console.error("[email] photographer assignment FAILED to", pEmail, ":", e?.message || e))
              );
            };

            sendToPhotographer(photographerEmail, photographerName);
            for (const coPhoto of additionalPhotographers) {
              sendToPhotographer(coPhoto.email, coPhoto.name);
            }

            await Promise.all(sends);
            console.log(`[email] manual booking sends complete for bookingId=${bookingId}`);
          } // end: resendKey exists

          // ── SMS notifications — independent of email key ──────────────────
          sendBookingConfirmedSms({
            booking: { ...bookingData, photographerPhone },
            tenant,
            photographerPhone,
          })
            .then(() => console.log(`[sms] booking confirmed SMS fired for bookingId=${bookingId}`))
            .catch((err) => console.error("[sms] manual booking SMS FAILED:", err?.message || err));

          // ── Agent portal link ─────────────────────────────────────────────
          sendAgentPortalEmail({
            tenantId: ctx.tenantId,
            booking: bookingData,
            tenant,
            reason: "booking",
          }).catch((err) => console.error("[agent-portal] email FAILED:", err?.message || err));

          // Each additional agent gets their OWN portal link (own access token),
          // scoped to their own agent record via clientEmails on the booking.
          for (const ac of additionalClients) {
            sendAgentPortalEmail({
              tenantId: ctx.tenantId,
              booking: { ...bookingData, clientEmail: ac.email, clientName: ac.name, clientPhone: ac.phone },
              tenant,
              reason: "booking",
            }).catch((err) => console.error("[agent-portal] email FAILED:", err?.message || err));
          }

          // ── Service agreement — send for signing ──────────────────────────
          // Sends a "Review & Sign" link (not just "reply I agree"), mints the
          // signing token, and logs the send to the booking's Activity so the
          // tenant can see it went out and later resend / remind from the listing.
          const agreementText = tenantData.bookingConfig?.serviceAgreement?.text;
          if (sendAgreementEmail && agreementText && clientEmail) {
            sendAgreementForSigning({
              tenantId: ctx.tenantId,
              tenant,
              booking: { ...bookingData, fullAddress },
              bookingId,
              agreementText,
            }).catch((err) => console.error("[agreement-email] FAILED:", err?.message || err));
          }

        } // end: if (tenant)
      } catch (emailErr) {
        console.error("[booking] notification error (non-fatal):", emailErr?.message || emailErr);
      }
    }

    return Response.json({ bookingId, ok: true });
  } catch (err) {
    console.error("Admin booking create error:", err);
    return Response.json({ error: "Failed to create booking." }, { status: 500 });
  }
}
