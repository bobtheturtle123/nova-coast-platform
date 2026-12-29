import { adminDb } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { sendReviewRequest } from "@/lib/email";
import { logBookingActivity } from "@/lib/activityLog";
import { safeDate } from "@/lib/dateUtils";

export const dynamic = "force-dynamic";

// Process async tasks in batches to avoid resource exhaustion.
async function batchedSettled(items, fn, batchSize = 10) {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.allSettled(items.slice(i, i + batchSize).map(fn));
  }
}

// Sends the post-delivery review-request email for jobs that are now due.
// Jobs are enqueued by lib/reviewRequests.scheduleReviewRequest on the first
// gallery delivery, scheduled ~1 day out. Mirrors the gallery-deliveries cron.
export async function GET(req) {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error("[cron/review-requests] CRON_SECRET env var is not set — aborting");
    return new Response("Server misconfiguration", { status: 500 });
  }
  if (authHeader !== `Bearer ${cronSecret}`) {
    console.error("[cron/review-requests] Unauthorized — bad or missing Authorization header");
    return new Response("Unauthorized", { status: 401 });
  }

  const now = new Date();
  let sent = 0, errors = 0, skipped = 0;

  console.log(`[cron/review-requests] Starting run at ${now.toISOString()}`);

  try {
    // Single-field query on status (no composite index); filter "due" in memory.
    const pendingSnap = await adminDb
      .collection("scheduledReviewRequests")
      .where("status", "==", "pending")
      .get();

    const dueDocs = pendingSnap.docs.filter((d) => {
      const at = safeDate(d.data().scheduledAt);
      return at && at <= now;
    });

    console.log(`[cron/review-requests] ${pendingSnap.size} pending, ${dueDocs.length} due`);

    await batchedSettled(dueDocs, async (doc) => {
      const job = doc.data();
      const { tenantId, bookingId, galleryId, to } = job;
      try {
        // Claim atomically to prevent duplicate sends on overlapping runs.
        await doc.ref.update({ status: "processing" });

        const tenant = await getTenantById(tenantId);
        if (!tenant) {
          await doc.ref.update({ status: "cancelled", error: "tenant not found" });
          skipped++;
          return;
        }

        // Respect the tenant turning the feature off after the job was queued.
        const ig = tenant.integrations || {};
        if (!ig.requestReviewsAfterDelivery || (!ig.googleReviewUrl && !ig.feedbackFormUrl)) {
          await doc.ref.update({ status: "cancelled", error: "review requests disabled or no URL" });
          skipped++;
          return;
        }

        // Load the booking for the client name (falls back gracefully).
        let booking = {};
        if (bookingId) {
          const bookingDoc = await adminDb
            .collection("tenants").doc(tenantId)
            .collection("bookings").doc(bookingId)
            .get();
          if (bookingDoc.exists) booking = bookingDoc.data();
        }

        await sendReviewRequest({ booking, tenant, to: to || [] });

        await doc.ref.update({ status: "sent", sentAt: now });

        // Log to the listing's activity so the tenant can confirm it went out
        // and when, and to whom.
        if (bookingId) {
          await logBookingActivity(tenantId, bookingId, {
            type: "review_request",
            title: "Review request email sent",
            channel: "email",
            recipient: (to || []).join(", ") || null,
            message: `Asked ${(to || []).join(", ") || "the client"} to leave a review.`,
          });
        }

        sent++;
        console.log(`[cron/review-requests] Sent review request ${doc.id} (gallery ${galleryId})`);
      } catch (err) {
        console.error(`[cron/review-requests] Failed for job ${doc.id}:`, err?.message);
        await doc.ref.update({ status: "error", error: err?.message || "unknown" }).catch(() => {});
        errors++;
      }
    });
  } catch (err) {
    console.error("[cron/review-requests] Fatal error querying scheduledReviewRequests:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }

  console.log(`[cron/review-requests] Run complete — sent=${sent} errors=${errors} skipped=${skipped}`);
  return Response.json({ ok: true, sent, errors, skipped });
}
