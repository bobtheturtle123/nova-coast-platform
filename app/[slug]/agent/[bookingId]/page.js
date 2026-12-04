import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";
import { getSqftTier, getItemPrice, roundMoney } from "@/lib/catalogUtils";
import { cookies } from "next/headers";
import Link from "next/link";
import AgentBookingClient from "./AgentBookingClient";

// Private portal page — never let search engines index it or cache a token.
export const metadata = { robots: { index: false, follow: false } };

export default async function AgentBookingPage({ params, searchParams }) {
  const { slug, bookingId } = params;
  const cookieStore = cookies();
  const token = cookieStore.get(`agt_${slug}`)?.value || searchParams?.token;

  const tenant = await getTenantBySlug(slug);
  if (!tenant) return <ErrorScreen message="Business not found." />;

  if (!token) return <LoginRedirect slug={slug} />;

  const agentsSnap = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("agents")
    .where("accessToken", "==", token)
    .limit(1)
    .get();

  if (agentsSnap.empty) return <ErrorScreen message="Invalid or expired link." />;

  const agent = agentsSnap.docs[0].data();

  // Fetch booking
  const bookingDoc = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("bookings").doc(bookingId)
    .get();

  if (!bookingDoc.exists) return <ErrorScreen message="Listing not found." />;

  const bookingData = bookingDoc.data();
  // Verify the agent owns this booking. Use the shared ownership check (primary
  // client email + denormalized clientEmails[] + additional clients) so an
  // additional agent who sees this listing on the hub can also open it — the
  // old clientEmail-only check wrongly denied those agents.
  if (!bookingBelongsToAgent(bookingData, agent.email)) {
    return <ErrorScreen message="You don't have access to this listing." />;
  }

  // Sanitize propertyWebsite — strip any Firestore Timestamps so props serialize cleanly
  function sanitizePw(obj) {
    if (!obj || typeof obj !== "object") return obj;
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v?.toDate) out[k] = v.toDate().toISOString();
      else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = sanitizePw(v);
      else out[k] = v;
    }
    return out;
  }

  function toIso(v) {
    if (!v) return null;
    if (v?.toDate) return v.toDate().toISOString();
    if (typeof v === "string") return v;
    return null;
  }

  const booking = {
    id:              bookingId,
    address:         bookingData.fullAddress || bookingData.address || "Property",
    addressLine:     bookingData.address     || "",
    city:            bookingData.city        || "",
    state:           bookingData.state       || "",
    zip:             bookingData.zip         || "",
    lat:             bookingData.lat         || null,
    lng:             bookingData.lng         || null,
    squareFootage:   bookingData.squareFootage || "",
    propertyType:    bookingData.propertyType  || "residential",
    clientName:      bookingData.clientName  || "",
    clientEmail:     bookingData.clientEmail || "",
    clientPhone:     bookingData.clientPhone || "",
    status:          bookingData.status      || "confirmed",
    workflowStatus:  bookingData.workflowStatus || null,
    shootDate:       toIso(bookingData.shootDate),
    createdAt:       toIso(bookingData.createdAt),
    depositPaid:     bookingData.depositPaid  || false,
    balancePaid:     bookingData.balancePaid  || false,
    paidInFull:      bookingData.paidInFull   || false,
    statusHistory:   (bookingData.statusHistory || []).map((h) => ({
      status:    h.status,
      changedAt: typeof h.changedAt === "string" ? h.changedAt : h.changedAt?.toDate?.()?.toISOString?.() ?? null,
      note:      h.note || null,
    })),
    propertyWebsite: bookingData.propertyWebsite ? sanitizePw(bookingData.propertyWebsite) : null,
    totalPrice:       bookingData.totalPrice       || 0,
    depositAmount:    bookingData.depositAmount    || 0,
    remainingBalance: bookingData.remainingBalance || 0,
    packageId:       bookingData.packageId   || null,
    packageIds:      bookingData.packageIds  || [],
    serviceIds:      bookingData.serviceIds  || [],
    addonIds:        bookingData.addonIds    || [],
  };

  // ── Resolve invoice line items to real product names ───────────────────────
  // The invoice tab used to print raw Firestore IDs (e.g. "Package — a3f9…").
  // Resolve every package/service/add-on id to its actual catalog name and
  // price, reading ALL products (including inactive/retired ones) so historical
  // orders still name the exact item purchased. Prices are recomputed with the
  // same sqft tier + quantity option the order was priced on, then reconciled
  // against the authoritative stored totals.
  const [pkgSnap, svcSnap, addonSnap] = await Promise.all([
    adminDb.collection("tenants").doc(tenant.id).collection("packages").get(),
    adminDb.collection("tenants").doc(tenant.id).collection("services").get(),
    adminDb.collection("tenants").doc(tenant.id).collection("addons").get(),
  ]);
  const catalogItem = {};
  const indexDocs = (snap, type) => snap.docs.forEach((d) => {
    const x = d.data();
    const entry = { name: x.name || null, price: x.price, priceTiers: x.priceTiers || null, quantityOptions: x.quantityOptions || null, type };
    catalogItem[d.id] = entry;
    if (x.id) catalogItem[x.id] = entry; // some ids are stored on the doc body too
  });
  indexDocs(pkgSnap, "package");
  indexDocs(svcSnap, "service");
  indexDocs(addonSnap, "addon");
  // Synthetic "custom-domain" add-on isn't in the addons collection.
  const dc = tenant.customDomainCharge;
  if (dc?.enabled && Number(dc.amount) > 0) {
    catalogItem["custom-domain"] = { name: "Custom Website Domain", price: Math.round(Number(dc.amount)), type: "addon" };
  }

  const tier         = getSqftTier(bookingData.squareFootage, tenant.pricingConfig);
  const itemOptions  = bookingData.itemOptions      || {};
  const optionLabels = bookingData.itemOptionLabels || {};
  const typeLabel    = { package: "Package", service: "Service", addon: "Add-on" };
  const resolveLine  = (id, kind) => {
    const it = catalogItem[id];
    const base = it?.name || typeLabel[kind] || "Item";
    const label = optionLabels[id] ? `${base} — ${optionLabels[id]}` : base;
    const amount = it ? roundMoney(getItemPrice(it, tier, itemOptions[id])) : null;
    return { type: kind, label, amount };
  };
  const pkgIds = (bookingData.packageIds && bookingData.packageIds.length)
    ? bookingData.packageIds
    : (bookingData.packageId ? [bookingData.packageId] : []);
  const lineItems = [
    ...pkgIds.map((id) => resolveLine(id, "package")),
    ...(bookingData.serviceIds || []).map((id) => resolveLine(id, "service")),
    ...(bookingData.addonIds   || []).map((id) => resolveLine(id, "addon")),
  ];

  const discountAmt = roundMoney((bookingData.promoDiscount || 0) + (bookingData.partnerDiscount || 0));
  const invoice = {
    lineItems,
    travelFee:        roundMoney(bookingData.travelFee || 0),
    discount:         discountAmt,
    discountLabel:    bookingData.promoCode
      ? `Promo (${bookingData.promoCode})`
      : (bookingData.partnerDiscountLabel || (bookingData.partnerDiscount > 0 ? "Partner discount" : "Discount")),
    total:            roundMoney(bookingData.totalPrice || 0),
    deposit:          roundMoney(bookingData.depositAmount || 0),
    remainingBalance: roundMoney(bookingData.remainingBalance || 0),
    depositPaid:      !!bookingData.depositPaid,
    balancePaid:      !!bookingData.balancePaid,
    paidInFull:       !!bookingData.paidInFull,
  };

  // Check if revision requests are enabled
  const allowRevisions = tenant.bookingConfig?.allowRevisionRequests === true;

  // Fetch existing revision requests for this booking (sort in memory to avoid composite index requirement)
  const revisionsSnap = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("revisionRequests")
    .where("bookingId", "==", bookingId)
    .limit(20)
    .get();

  const revisions = revisionsSnap.docs
    .map((d) => {
      const r = d.data();
      return {
        id:          d.id,
        status:      r.status,
        message:     r.message,
        requestedAt: r.requestedAt?.toDate?.()?.toISOString?.() ?? null,
        adminNotes:  r.adminNotes || "",
        resolvedAt:  r.resolvedAt?.toDate?.()?.toISOString?.() ?? null,
      };
    })
    .sort((a, b) => (b.requestedAt || "") > (a.requestedAt || "") ? 1 : -1);

  // Fetch gallery
  let gallery = null;
  if (bookingData.galleryId) {
    const galleryDoc = await adminDb
      .collection("tenants").doc(tenant.id)
      .collection("galleries").doc(bookingData.galleryId)
      .get();
    if (galleryDoc.exists) {
      const gd = galleryDoc.data();
      const media  = gd.media || [];
      const images = media.filter((m) => !m.fileType?.startsWith("video/"));
      const videos = media.filter((m) =>  m.fileType?.startsWith("video/"));
      // Photo category folders, in the studio's saved order when present, with
      // the per-category photo count — so the agent can choose which categories
      // appear on their public property website.
      const catMap = gd.categories || {};
      const savedOrder = Array.isArray(gd.categoryOrder) ? gd.categoryOrder.filter((c) => c in catMap) : [];
      const catNames = [...savedOrder, ...Object.keys(catMap).filter((c) => !savedOrder.includes(c))];
      const photoCategories = catNames
        .map((name) => ({ name, count: (catMap[name] || []).length }))
        .filter((c) => c.count > 0);
      gallery = {
        id:                    bookingData.galleryId,
        delivered:             gd.delivered              || false,
        unlocked:              gd.unlocked               || false,
        accessToken:           gd.accessToken            || null,
        matterportUrl:         gd.matterportUrl          || null,
        videoUrl:              gd.videoUrl               || null,
        showPropertyWebsiteLink: gd.showPropertyWebsiteLink !== false,
        imageCount:            images.length,
        videoCount:            videos.length,
        coverUrl:              images[0]?.url            || null,
        photoCategories,
        websiteHiddenCategories: Array.isArray(gd.websiteHiddenCategories) ? gd.websiteHiddenCategories : [],
        // Thumbnails so the agent can flag specific photos in a revision request.
        images:                images.filter((m) => !m.hidden).slice(0, 60).map((m, i) => ({
          key:  m.key || null,
          url:  m.url || null,
          name: m.fileName || m.name || `Photo ${i + 1}`,
        })),
      };
    }
  }

  const branding = {
    primary: tenant.branding?.primaryColor || "#3486cf",
    accent:  tenant.branding?.accentColor  || "#c9a96e",
    bizName: tenant.branding?.businessName || tenant.businessName || "",
  };

  return (
    <AgentBookingClient
      booking={booking}
      invoice={invoice}
      gallery={gallery}
      branding={branding}
      slug={slug}
      token={token}
      allowRevisions={allowRevisions}
      revisions={revisions}
    />
  );
}

function ErrorScreen({ message }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <div className="text-center max-w-sm">
        <p className="text-4xl mb-4">🔒</p>
        <p className="text-gray-700 font-medium mb-2">Access Required</p>
        <p className="text-gray-400 text-sm">{message}</p>
      </div>
    </div>
  );
}

function LoginRedirect({ slug }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <div className="text-center max-w-sm">
        <p className="text-4xl mb-4">🔒</p>
        <p className="text-gray-700 font-medium mb-2">Sign in to view your listing</p>
        <p className="text-gray-400 text-sm mb-6">
          You need to be signed in to your agent portal to access this listing.
        </p>
        <a
          href={`/${slug}/agent/login`}
          className="inline-block bg-[#3486cf] text-white text-sm font-semibold px-6 py-3 rounded-xl hover:bg-[#2a72b8] transition-colors"
        >
          Sign In to Portal →
        </a>
        <p className="text-xs text-gray-400 mt-4">
          New here?{" "}
          <a href={`/${slug}/agent/register`} className="text-[#3486cf] hover:underline">
            Create an account
          </a>
        </p>
      </div>
    </div>
  );
}
