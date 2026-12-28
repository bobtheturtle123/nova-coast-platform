// Queueing for the post-delivery review-request email.
//
// When a tenant has enabled "Request a review after delivery", we DON'T ask for
// the review inline in the gallery-delivery email. Instead we enqueue a job here
// on the FIRST delivery of a gallery, scheduled for ~1 day later, and the
// review-requests cron sends it. This keeps the delivery email clean and gives
// the client time to actually look at their media before being asked.

import { adminDb } from "@/lib/firebase-admin";

// 1 day after delivery.
export const REVIEW_DELAY_MS = 24 * 60 * 60 * 1000;

// Enqueue a review-request email for a just-delivered gallery.
//  - isFirstDelivery: only the first delivery enqueues (re-sends never duplicate)
//  - gated on tenant.integrations.requestReviewsAfterDelivery
//  - needs at least one review destination (Google review URL or feedback form)
//  - needs at least one recipient
// Fire-and-forget safe: never throws into the delivery flow.
export async function scheduleReviewRequest({
  tenantId, tenant, booking, galleryId, recipients, isFirstDelivery, now = new Date(),
}) {
  try {
    if (!tenantId || !galleryId || !booking) return;
    if (!isFirstDelivery) return;

    const ig = tenant?.integrations || {};
    if (!ig.requestReviewsAfterDelivery) return;
    if (!ig.googleReviewUrl && !ig.feedbackFormUrl) return;

    const to = [...new Set(
      (Array.isArray(recipients) ? recipients : [recipients])
        .concat(booking.clientEmail ? [booking.clientEmail] : [])
        .filter(Boolean)
    )];
    if (to.length === 0) return;

    // Dedupe: don't enqueue twice for the same gallery (single-field query, no
    // composite index needed — filter the rest in memory).
    const existing = await adminDb
      .collection("scheduledReviewRequests")
      .where("galleryId", "==", galleryId)
      .get();
    const already = existing.docs.some((d) => {
      const s = d.data()?.status;
      return s === "pending" || s === "processing" || s === "sent";
    });
    if (already) return;

    await adminDb.collection("scheduledReviewRequests").add({
      tenantId,
      bookingId: booking.id || booking.bookingId || null,
      galleryId,
      to,
      status: "pending",
      scheduledAt: new Date(now.getTime() + REVIEW_DELAY_MS),
      createdAt: now,
    });
  } catch (err) {
    // Never block or fail a delivery because the review email couldn't be queued.
    console.error("[reviewRequests] scheduleReviewRequest failed:", err?.message);
  }
}
