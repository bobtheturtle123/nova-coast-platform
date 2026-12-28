import { adminDb } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { sendGalleryDelivery } from "@/lib/email";
import { sendAgentPortalEmail } from "@/lib/sendAgentPortal";
import { sendMediaDeliveredSms } from "@/lib/sms";
import { getAppUrl } from "@/lib/appUrl";
import { safeDate } from "@/lib/dateUtils";
import { scheduleReviewRequest } from "@/lib/reviewRequests";

export const dynamic = "force-dynamic";

// Process an array of async tasks in batches to prevent resource exhaustion
async function batchedSettled(items, fn, batchSize = 10) {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.allSettled(items.slice(i, i + batchSize).map(fn));
  }
}

export async function GET(req) {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error("[cron/gallery-deliveries] CRON_SECRET env var is not set — aborting");
    return new Response("Server misconfiguration", { status: 500 });
  }
  if (authHeader !== `Bearer ${cronSecret}`) {
    console.error("[cron/gallery-deliveries] Unauthorized — bad or missing Authorization header");
    return new Response("Unauthorized", { status: 401 });
  }

  const now  = new Date();
  let sent   = 0;
  let errors = 0;
  let skipped = 0;

  console.log(`[cron/gallery-deliveries] Starting run at ${now.toISOString()}`);

  try {
    // Query by status only — a single-field index Firestore maintains
    // automatically. Combining status "==" with a scheduledAt "<=" range on a
    // different field would require a composite index (which wasn't deployed and
    // made every run throw FAILED_PRECONDITION, so nothing ever sent). Pending
    // jobs are few, so we filter "due" in memory instead.
    const pendingSnap = await adminDb
      .collection("scheduledDeliveries")
      .where("status", "==", "pending")
      .get();

    const dueDocs = pendingSnap.docs.filter((d) => {
      const at = safeDate(d.data().scheduledAt);
      return at && at <= now;
    });

    console.log(`[cron/gallery-deliveries] ${pendingSnap.size} pending, ${dueDocs.length} due`);

    console.log(`[cron/gallery-deliveries] Processing ${dueDocs.length} jobs in batches of 10`);

    await batchedSettled(dueDocs, async (doc) => {
        const job = doc.data();
        const { tenantId, galleryId, subject, note, to, cc } = job;

        const schedAt = safeDate(job.scheduledAt);
        console.log(`[cron/gallery-deliveries] Processing job ${doc.id} — gallery ${galleryId} scheduled ${schedAt ? schedAt.toISOString() : "unknown"}`);

        try {
          // Claim the job atomically — prevents duplicate sends if cron overlaps
          const galleryRef = adminDb
            .collection("tenants").doc(tenantId)
            .collection("galleries").doc(galleryId);

          await Promise.all([
            doc.ref.update({ status: "processing" }),
            galleryRef.update({ "scheduledDelivery.status": "processing" }).catch(() => {}),
          ]);

          const [galleryDoc, tenant] = await Promise.all([
            galleryRef.get(),
            getTenantById(tenantId),
          ]);

          if (!galleryDoc.exists) {
            console.warn(`[cron/gallery-deliveries] Gallery ${galleryId} not found — cancelling job ${doc.id}`);
            await doc.ref.update({ status: "cancelled", error: "gallery not found" });
            skipped++;
            return;
          }

          const gallery = galleryDoc.data();

          const bookingDoc = await adminDb
            .collection("tenants").doc(tenantId)
            .collection("bookings").doc(gallery.bookingId)
            .get();

          if (!bookingDoc.exists) {
            console.warn(`[cron/gallery-deliveries] Booking ${gallery.bookingId} not found — cancelling job ${doc.id}`);
            await doc.ref.update({ status: "cancelled", error: "booking not found" });
            skipped++;
            return;
          }

          const booking = bookingDoc.data();

          console.log(`[cron/gallery-deliveries] Sending gallery delivery email for job ${doc.id} to ${(to || []).join(", ")}`);

          await sendGalleryDelivery({
            booking,
            galleryToken: gallery.accessToken,
            tenant,
            subject,
            note,
            to:  to  || [],
            cc:  cc  || [],
          });

          console.log(`[cron/gallery-deliveries] Email sent for job ${doc.id}`);

          // Add recipients to authorized emails list (same as immediate delivery)
          const allRecipients  = [...new Set([...(to || []), ...(cc || [])])];
          const existingAuth   = gallery.authorizedEmails || [];
          const mergedAuth     = [...new Set([...existingAuth, ...allRecipients])];

          // Advance the booking to "delivered" and stamp deliveredAt on first
          // delivery only (so turnaround metrics reflect the original send).
          const bookingUpdate = { workflowStatus: "delivered" };
          if (!booking.deliveredAt) bookingUpdate.deliveredAt = now;

          await Promise.all([
            galleryRef.update({
              delivered:          true,
              deliveredAt:        now,
              scheduledDelivery:  null,
              authorizedEmails:   mergedAuth,
            }),
            doc.ref.update({ status: "sent", sentAt: now }),
            adminDb.collection("tenants").doc(tenantId)
              .collection("bookings").doc(gallery.bookingId)
              .update(bookingUpdate)
              .catch((e) => console.error("[cron/gallery-deliveries] booking update failed:", e?.message)),
          ]);

          // Schedule the post-delivery review-request email (~1 day later) when
          // the tenant has it enabled. First delivery only.
          scheduleReviewRequest({
            tenantId, tenant, booking, galleryId,
            recipients: (to || []), isFirstDelivery: !gallery.deliveredAt,
          }).catch(() => {});

          // Log the scheduled delivery in the gallery activity log. The send was
          // automated, so credit the member who scheduled it (jobs created before
          // this was recorded have no name — those stay unattributed).
          const by = job.scheduledByName
            ? ` (scheduled by ${job.scheduledByName}${job.scheduledByRole ? `, ${job.scheduledByRole}` : ""})`
            : "";
          galleryRef.collection("activityLog").add({
            event:      "delivered",
            timestamp:  now,
            recipients: allRecipients,
            scheduledAt: schedAt || null,
            note:       (allRecipients.length ? `Scheduled delivery sent to ${allRecipients.join(", ")}` : "Scheduled delivery sent") + by,
            actorId:    job.scheduledById   || null,
            actorName:  job.scheduledByName || null,
            actorRole:  job.scheduledByRole || null,
            scheduled:  true,
          }).catch(() => {});

          // Advance booking workflow status to "delivered"
          if (booking.id || gallery.bookingId) {
            adminDb.collection("tenants").doc(tenantId)
              .collection("bookings").doc(booking.id || gallery.bookingId)
              .update({ workflowStatus: "delivered" })
              .catch((e) => console.error("[cron/gallery-deliveries] workflowStatus update failed:", e?.message));
          }

          // Fire-and-forget side effects
          const appUrl     = getAppUrl();
          const galleryUrl = gallery.accessToken
            ? `${appUrl}/${tenant?.slug}/gallery/${gallery.accessToken}`
            : null;

          sendAgentPortalEmail({ tenantId, booking, tenant, reason: "delivery" }).catch((e) => {
            console.warn(`[cron/gallery-deliveries] Agent portal email failed for job ${doc.id}:`, e.message);
          });
          sendMediaDeliveredSms({ booking, tenant, galleryUrl }).catch((e) => {
            console.warn(`[cron/gallery-deliveries] SMS failed for job ${doc.id}:`, e.message);
          });

          // Fire the delivered webhook so scheduled deliveries also trigger Zaps
          // (e.g. a post-delivery feedback email) — same as immediate delivery.
          await (async () => {
            try {
              const { dispatchZapier, bookingWebhookData } = await import("@/lib/zapier");
              await dispatchZapier(tenant, "booking.delivered", bookingWebhookData({ ...booking, status: "delivered", galleryLink: galleryUrl }));
            } catch {}
          })();

          sent++;
          console.log(`[cron/gallery-deliveries] Job ${doc.id} complete — sent=${sent}`);
        } catch (err) {
          console.error(`[cron/gallery-deliveries] Failed for job ${doc.id} (gallery ${galleryId}):`, err);
          const galleryRef = adminDb
            .collection("tenants").doc(tenantId)
            .collection("galleries").doc(galleryId);
          await Promise.all([
            doc.ref.update({ status: "error", error: err.message }).catch(() => {}),
            galleryRef.update({ "scheduledDelivery.status": "error" }).catch(() => {}),
          ]);
          errors++;
        }
    });
  } catch (err) {
    console.error("[cron/gallery-deliveries] Fatal error querying scheduledDeliveries:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }

  console.log(`[cron/gallery-deliveries] Run complete — sent=${sent} errors=${errors} skipped=${skipped}`);
  return Response.json({ ok: true, sent, errors, skipped });
}
