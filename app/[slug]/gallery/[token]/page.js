import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { deviceLabel } from "@/lib/deviceLabel";
import GalleryClient from "./GalleryClient";

export default async function TenantGalleryPage({ params }) {
  const { slug, token } = params;
  const reqHeaders = headers();

  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  // Find gallery by token in this tenant's subcollection
  const snap = await adminDb
    .collection("tenants")
    .doc(tenant.id)
    .collection("galleries")
    .where("accessToken", "==", token)
    .limit(1)
    .get();

  if (snap.empty) notFound();

  const galleryDoc = snap.docs[0];
  const gallery = { id: galleryDoc.id, ...galleryDoc.data() };

  // Fetch booking for balance info + viewer identity
  let booking = null;
  if (gallery.bookingId) {
    const bookingDoc = await adminDb
      .collection("tenants")
      .doc(tenant.id)
      .collection("bookings")
      .doc(gallery.bookingId)
      .get();
    if (bookingDoc.exists) {
      booking = { id: bookingDoc.id, ...bookingDoc.data() };
    }
  }

  // Self-heal: if the client already paid in full but this gallery was created
  // (or left) locked, unlock it now so downloads work. Covers galleries created
  // after an upfront full payment, where the pay-to-unlock path never ran.
  const paidInFull = booking?.paidInFull === true || booking?.balancePaid === true
    || (booking && booking.depositPaid === true && Number(booking.remainingBalance) === 0);
  if (paidInFull && !gallery.unlocked) {
    gallery.unlocked = true;
    adminDb
      .collection("tenants").doc(tenant.id)
      .collection("galleries").doc(galleryDoc.id)
      .update({ unlocked: true, unlockedAt: new Date() })
      .catch(() => {});
  }

  // Log gallery view — respects tenant's viewer tracking preference (default: on).
  //
  // We DON'T stamp the view with the booking client's name: a single gallery
  // link is shared, so every opener (client, their assistant, a co-agent) would
  // otherwise show up as "the client" and make it look like one person is
  // constantly viewing. Instead we record device + IP, which actually tells
  // separate people apart. We also collapse rapid repeat opens from the same
  // IP within a 30-minute window so a few refreshes aren't logged as many views.
  if (tenant.gallerySettings?.viewerTracking !== false) {
    const ip =
      reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      reqHeaders.get("x-real-ip") ||
      null;
    const ua = reqHeaders.get("user-agent") || null;
    const device = deviceLabel(ua);

    (async () => {
      try {
        // Collapse repeat views from the same IP within the last 30 minutes.
        if (ip) {
          const DEDUP_MS = 30 * 60 * 1000;
          const recent = await adminDb
            .collection("tenants").doc(tenant.id)
            .collection("galleries").doc(galleryDoc.id)
            .collection("activityLog")
            .orderBy("timestamp", "desc")
            .limit(12)
            .get();
          const now = Date.now();
          const dup = recent.docs.some((d) => {
            const v = d.data();
            if (v.event !== "view" || v.ip !== ip) return false;
            const t = v.timestamp?.toDate?.()?.getTime?.() || 0;
            return t && now - t < DEDUP_MS;
          });
          if (dup) return;
        }

        await adminDb
          .collection("tenants").doc(tenant.id)
          .collection("galleries").doc(galleryDoc.id)
          .collection("activityLog")
          .add({
            event:     "view",
            timestamp: new Date(),
            ip,
            userAgent: ua,
            device,
          });
      } catch { /* non-fatal */ }
    })();
  }

  return (
    <GalleryClient
      gallery={JSON.parse(JSON.stringify(gallery))}
      booking={booking ? JSON.parse(JSON.stringify(booking)) : null}
      tenant={JSON.parse(JSON.stringify(tenant))}
      slug={slug}
      token={token}
    />
  );
}
