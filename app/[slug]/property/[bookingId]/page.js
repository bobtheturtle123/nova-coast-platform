import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { notFound } from "next/navigation";
import PropertyWebsiteClient from "./PropertyWebsiteClient";

// Always render fresh from Firestore so Template & Style (and any other) edits
// show immediately — previously the cached route only updated when the publish
// state changed, forcing an unpublish/republish to see template changes.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) return { robots: { index: false } };
  const bookingDoc = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("bookings").doc(params.bookingId)
    .get();
  if (!bookingDoc.exists) return { robots: { index: false } };
  const booking = bookingDoc.data();
  const pw = booking.propertyWebsite;
  if (!pw?.published) return { robots: { index: false, follow: false } };
  const address = pw.customName || pw.address || booking.fullAddress || booking.address || "Property";
  const biz = tenant.branding?.businessName || tenant.businessName;
  const canonical = `https://kyoriaos.com/${params.slug}/property/${params.bookingId}`;
  return {
    title: `${address} | ${biz}`,
    description: pw.description?.slice(0, 160) || `View photos and details for ${address}`,
    alternates: { canonical },
    openGraph: {
      title: address,
      url: canonical,
      images: pw.heroImageUrl ? [{ url: pw.heroImageUrl }] : [],
    },
  };
}

export default async function PropertyWebsitePage({ params, searchParams }) {
  let tenant;
  try {
    tenant = await getTenantBySlug(params.slug);
  } catch (err) {
    console.error("[property page] tenant lookup error:", err);
  }
  if (!tenant) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <p className="text-white/60 text-lg">Property listing not found.</p>
      </div>
    );
  }

  const bookingDoc = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("bookings").doc(params.bookingId)
    .get();

  if (!bookingDoc.exists) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <p className="text-white/60 text-lg">Listing not found.</p>
      </div>
    );
  }
  const rawBooking = bookingDoc.data();

  // Recursively strip Firestore Timestamps and other non-serializable values
  function sanitize(val) {
    if (val === null || val === undefined) return val;
    if (val?.toDate) return val.toDate().toISOString();
    if (Array.isArray(val)) return val.map(sanitize);
    if (typeof val === "object") {
      const out = {};
      for (const [k, v] of Object.entries(val)) out[k] = sanitize(v);
      return out;
    }
    return val;
  }

  const booking = sanitize(rawBooking);
  const pw = booking.propertyWebsite;

  // Publishing is the tenant's explicit decision to make the marketing site
  // public, so honor it regardless of payment status. (Previously an unpaid
  // balance also locked it, which silently overrode an explicit "Publish" — the
  // high-res gallery downloads remain payment-gated separately.)
  if (!pw?.published) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center">
          <p className="text-white/60 text-lg">This property page is not yet available.</p>
          <p className="text-white/30 text-sm mt-2">Please check back later.</p>
        </div>
      </div>
    );
  }

  // Fetch gallery
  let galleryMedia = [];
  let galleryCoverUrl = null;
  let galleryMatterportUrl = null;
  let galleryFloorPlans = [];
  if (booking.galleryId) {
    const galleryDoc = await adminDb
      .collection("tenants").doc(tenant.id)
      .collection("galleries").doc(booking.galleryId)
      .get();
    if (galleryDoc.exists) {
      const gallery = galleryDoc.data();
      const allMedia = gallery.media || [];
      // Categories the studio marked "hide on website" are excluded from the
      // public property site (they're still delivered to the client gallery).
      const hiddenCats = Array.isArray(gallery.websiteHiddenCategories) ? gallery.websiteHiddenCategories : [];
      const keyToCat = {};
      if (hiddenCats.length) {
        for (const [cat, keys] of Object.entries(gallery.categories || {})) {
          for (const k of (keys || [])) keyToCat[k] = cat;
        }
      }
      const isHidden = (m) => hiddenCats.length > 0 && m.key && hiddenCats.includes(keyToCat[m.key]);
      const images = allMedia.filter((m) => !m.fileType?.startsWith("video/") && !isHidden(m));
      const videos = allMedia.filter((m) => m.fileType?.startsWith("video/") && !isHidden(m));
      // Send the FULL visible photo set — the client shows 12 first and reveals
      // the rest 12-at-a-time via "Load More" (no server-side preview cap here).
      galleryMedia = [...images, ...videos];
      // The cover is the studio's explicit pick (coverKey) when it's a visible
      // photo, else the first photo in editor order. Pass it explicitly so the
      // hero always tracks the live cover instead of any stale pw.heroImageUrl.
      galleryCoverUrl = ((gallery.coverKey && images.find((m) => m.key === gallery.coverKey)) || images[0])?.url || null;
      if (gallery.matterportUrl && !gallery.matterportHidden) {
        galleryMatterportUrl = gallery.matterportUrl;
      }
      galleryFloorPlans = (gallery.floorPlans || []).filter((p) => !p.hidden);
    }
  }

  const branding = {
    primary:  tenant.branding?.primaryColor  || "#3486cf",
    accent:   tenant.branding?.accentColor   || "#c9a96e",
    bizName:  tenant.branding?.businessName  || tenant.businessName || "",
    tagline:  tenant.branding?.tagline       || "",
    logo:     tenant.branding?.logoUrl       || null,
  };

  // ?unbranded=1 strips photographer branding and agent contact info
  const isUnbranded = searchParams?.unbranded === "1" || searchParams?.unbranded === "true";
  const pwForClient = isUnbranded ? { ...pw, branded: false } : pw;

  return (
    <PropertyWebsiteClient
      pw={pwForClient}
      booking={{
        fullAddress: booking.fullAddress,
        address:     booking.address,
        clientName:  booking.clientName,
        clientEmail: booking.clientEmail,
      }}
      galleryMedia={galleryMedia}
      galleryCoverUrl={galleryCoverUrl}
      galleryMatterportUrl={galleryMatterportUrl}
      galleryFloorPlans={galleryFloorPlans}
      branding={branding}
      bookingId={params.bookingId}
      tenantSlug={params.slug}
    />
  );
}
