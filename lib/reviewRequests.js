// Queueing for the post-delivery review-request email.
//
// When a tenant has enabled "Request a review after delivery", we DON'T ask for
// the review inline in the gallery-delivery email. Instead we enqueue a job here
// on the FIRST delivery of a gallery, scheduled for ~1 day later, and the
// review-requests cron sends it. This keeps the delivery email clean and gives
// the client time to actually look at their media before being asked.

import { adminDb } from "@/lib/firebase-admin";
import { logBookingActivity } from "@/lib/activityLog";

const DAY_MS = 24 * 60 * 60 * 1000;

// Default: 1 day after delivery. Tenants can override via
// integrations.reviewDelayDays (0–90). Kept exported for callers/tests.
export const REVIEW_DELAY_MS = DAY_MS;

// How long after delivery to wait before sending the review email, from the
// tenant's setting. Clamped to a sane 0–90 day window; falls back to 1 day.
// 0 = send on the next hourly cron run (same day).
export function reviewDelayMsFor(tenant) {
  const days = Number(tenant?.integrations?.reviewDelayDays);
  if (!Number.isFinite(days) || days < 0) return DAY_MS;
  return Math.min(90, days) * DAY_MS;
}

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

    const scheduledAt = new Date(now.getTime() + reviewDelayMsFor(tenant));
    const bookingId = booking.id || booking.bookingId || null;

    await adminDb.collection("scheduledReviewRequests").add({
      tenantId,
      bookingId,
      galleryId,
      to,
      status: "pending",
      scheduledAt,
      createdAt: now,
    });

    // Record on the listing's activity log so the tenant can see a review email
    // is queued and for when (the cron logs again when it actually sends).
    if (bookingId) {
      const when = scheduledAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      logBookingActivity(tenantId, bookingId, {
        type: "review_request_scheduled",
        title: `Review request scheduled for ${when}`,
        channel: "email",
        recipient: to.join(", ") || null,
        message: `A review-request email is scheduled to send ${when} to ${to.join(", ") || "the client"}.`,
      }).catch(() => {});
    }
  } catch (err) {
    // Never block or fail a delivery because the review email couldn't be queued.
    console.error("[reviewRequests] scheduleReviewRequest failed:", err?.message);
  }
}
