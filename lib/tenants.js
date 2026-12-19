import { adminDb, adminAuth } from "@/lib/firebase-admin";

// ─────────────────────────────────────────────────────────────────────────────
// SLUG HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a business name to a URL-safe slug.
 * "KyoriaOS Media" → "kyoriaos-media"
 */
export function toSlug(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48);
}

/**
 * Check if a slug is taken by another tenant.
 */
export async function isSlugTaken(slug, excludeTenantId = null) {
  const snap = await adminDb
    .collection("tenants")
    .where("slug", "==", slug)
    .limit(1)
    .get();

  if (snap.empty) return false;
  if (excludeTenantId && snap.docs[0].id === excludeTenantId) return false;
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// TENANT CRUD
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch tenant by slug (public — used in booking flow).
 * Returns null if not found.
 */
// Deep-serialize any object coming from Firestore so it can be passed as
// Next.js Server→Client Component props. Recursively converts Timestamps to
// ISO strings and strips undefined values.
export function deepSerialize(val) {
  if (val === null || val === undefined) return val ?? null;
  if (typeof val?.toDate === "function") return val.toDate().toISOString();
  if (Array.isArray(val)) return val.map(deepSerialize);
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deepSerialize(v);
    }
    return out;
  }
  return val;
}

function serializeTenant(id, data) {
  return deepSerialize({ id, ...data });
}

export async function getTenantBySlug(slug) {
  const snap = await adminDb
    .collection("tenants")
    .where("slug", "==", slug)
    .limit(1)
    .get();

  if (snap.empty) return null;
  const doc = snap.docs[0];
  return serializeTenant(doc.id, doc.data());
}

// In-process TTL cache for tenant lookups.
// Eliminates duplicate reads inside cron loops and notification batches.
// Per-instance only (serverless) — 5-minute TTL prevents stale data accumulating.
const _tenantCache = new Map();
const TENANT_TTL = 5 * 60 * 1000;

export function _invalidateTenantCache(tenantId) {
  _tenantCache.delete(tenantId);
}

/**
 * Fetch tenant by ID (cached — 5 min TTL).
 */
export async function getTenantById(tenantId) {
  const cached = _tenantCache.get(tenantId);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const doc = await adminDb.collection("tenants").doc(tenantId).get();
  if (!doc.exists) return null;
  const tenant = serializeTenant(doc.id, doc.data());
  _tenantCache.set(tenantId, { data: tenant, expiresAt: Date.now() + TENANT_TTL });
  return tenant;
}

/**
 * Create a new tenant document and set Firebase custom claims.
 */
export async function createTenant({
  uid,           // Firebase Auth UID of the owner
  email,
  ownerName = "",
  businessName,
  slug,
  phone = "",
  fromZip = "",
  referralCode = null,
  referredBy   = null,
  trialDays    = 3,
}) {
  // Atomic per-owner guard: a Firestore transaction on tenantOwners/{uid}
  // ensures that concurrent registrations (double-click, retries, two
  // serverless instances) all resolve to ONE tenantId instead of creating
  // duplicate tenants. The transaction is the source of truth for "does this
  // account already own a tenant".
  const ownerGuardRef = adminDb.collection("tenantOwners").doc(uid);
  const { tenantId, alreadyOwned } = await adminDb.runTransaction(async (tx) => {
    const g = await tx.get(ownerGuardRef);
    if (g.exists && g.data().tenantId) {
      return { tenantId: g.data().tenantId, alreadyOwned: true };
    }
    const newId = adminDb.collection("tenants").doc().id;
    tx.set(ownerGuardRef, { uid, tenantId: newId, createdAt: new Date() });
    return { tenantId: newId, alreadyOwned: false };
  });

  // Idempotent: if this owner already had a tenant, don't re-seed / overwrite —
  // just make sure the claim is set and return it.
  if (alreadyOwned) {
    const existing = await adminDb.collection("tenants").doc(tenantId).get();
    if (existing.exists) {
      await adminAuth.setCustomUserClaims(uid, { role: "owner", tenantId }).catch(() => {});
      return tenantId;
    }
    // Guard existed but tenant doc doesn't (interrupted first run) — fall
    // through and create it under the reserved id.
  }

  const branding = {
    businessName,
    tagline: "Professional real estate photography",
    primaryColor: "#3486cf",
    accentColor: "#c9a96e",
    logoUrl: "",
  };

  const defaultServices = [];
  const defaultPackages = [];
  const defaultAddons   = [];

  const batch = adminDb.batch();

  // Tenant document
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  batch.set(tenantRef, {
    id: tenantId,
    slug,
    businessName,
    ownerName,
    email,
    phone,
    fromZip,
    branding,
    ownerUid: uid,
    subscriptionStatus: "trialing",   // "trialing" | "active" | "past_due" | "canceled"
    subscriptionPlan:   "starter",    // "starter" | "pro" | "agency"
    stripeCustomerId:   null,
    stripeSubscriptionId: null,
    stripeConnectAccountId: null,
    stripeConnectOnboarded: false,
    trialEndsAt: new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000),
    createdAt: new Date(),
    // Referral program
    referralCode:             referralCode || null,
    referredBy:               referredBy   || null,
    referralCredits:          0,
    referralRewardsThisMonth: 0,
    referralRewardCap:        20000, // $200/month cap in cents
  });

  // Seed default services
  for (const svc of defaultServices) {
    batch.set(tenantRef.collection("services").doc(svc.id), svc);
  }
  for (const pkg of defaultPackages) {
    batch.set(tenantRef.collection("packages").doc(pkg.id), pkg);
  }
  for (const addon of defaultAddons) {
    batch.set(tenantRef.collection("addons").doc(addon.id), addon);
  }

  await batch.commit();

  // Set custom claims on the Firebase user
  await adminAuth.setCustomUserClaims(uid, {
    role: "owner",
    tenantId,
  });

  return tenantId;
}

// ─────────────────────────────────────────────────────────────────────────────
// DEFAULT CATALOG (seeded on registration)
// ─────────────────────────────────────────────────────────────────────────────

function getDefaultServices() {
  return [
    {
      id: "classicDaytime", name: "Classic Daytime Photography",
      description: "Corner-to-corner interior and exterior coverage built for clean MLS presentation. Every space documented with wide-angle, professionally edited photos.",
      price: 250,
      priceTiers: { Tiny: 250, Small: 275, Medium: 325, Large: 375, XL: 475, XXL: 525 },
    },
    {
      id: "luxuryDaytime", name: "Luxury Daytime Photography",
      description: "Story-driven photography with selective framing, elevated lighting, and detail shots. Recommended for listings $1M+.",
      price: 399,
      priceTiers: { Tiny: 399, Small: 449, Medium: 549, Large: 649, XL: 749, XXL: 849 },
    },
    {
      id: "drone", name: "Drone Photography",
      description: "~15 aerial images from multiple altitudes and angles. Subject to FAA airspace authorization.",
      price: 299,
    },
    {
      id: "realTwilight", name: "Twilight Photography",
      description: "True golden and blue-hour exterior captures scheduled at dusk for maximum curb appeal. 6–10 edited exterior photos.",
      price: 399,
      priceTiers: { Tiny: 399, Small: 449, Medium: 499, Large: 549, XL: 599, XXL: 675 },
    },
    {
      id: "premiumCinematicVideo", name: "Cinematic Property Video",
      description: "60-second horizontal walkthrough video with aerial drone. Delivered within 48–72 hours.",
      price: 375,
      priceTiers: { Tiny: 375, Small: 475, Medium: 525, Large: 599, XL: 699, XXL: 850 },
    },
    {
      id: "luxuryCinematicVideo", name: "Luxury Cinematic Video",
      description: "Dramatic day-to-night production combining daytime and twilight footage. Aerial drone included. Delivered within 48–72 hours.",
      price: 899,
      priceTiers: { Tiny: 899, Small: 1099, Medium: 1199, Large: 1299, XL: 1499, XXL: 1699 },
    },
    {
      id: "socialReel", name: "Signature Social Media Reel",
      description: "Agent on camera with property walkthrough. 60 seconds or two 20-second cuts. Vertical format for Reels, TikTok, and Shorts.",
      price: 475,
      priceTiers: { Tiny: 475, Small: 575, Medium: 625, Large: 699, XL: 799, XXL: 950 },
    },
    {
      id: "matterport", name: "Matterport 3D Tour",
      description: "Interactive 3D virtual walkthrough. Next-day delivery. 4 months hosting included.",
      price: 250,
      priceTiers: { Tiny: 250, Small: 325, Medium: 425, Large: 425, XL: 599, XXL: 699 },
    },
    {
      id: "zillow3d", name: "Zillow 3D Tour",
      description: "Integrates directly into your Zillow listing. No ongoing hosting fees. Stays live until sold.",
      price: 250,
      priceTiers: { Tiny: 250, Small: 325, Medium: 425, Large: 425, XL: 599, XXL: 699 },
    },
  ];
}

function getDefaultPackages() {
  return [
    {
      id: "essentials", name: "Essentials",
      tagline: "More listing views. Professional photos, drone, and twilight ready to publish within 24 hours.",
      price: 549,
      priceTiers: { Tiny: 549, Small: 599, Medium: 649, Large: 699, XL: 799, XXL: 899 },
      includes: ["classicDaytime", "drone"],
      featured: false,
      deliverables: "Photos delivered within 24 hours · Includes 1 digital twilight",
    },
    {
      id: "prime", name: "Prime",
      tagline: "More showings. Luxury photography and real twilight that make buyers stop scrolling and book a tour.",
      price: 1199,
      priceTiers: { Tiny: 1199, Small: 1299, Medium: 1499, Large: 1599, XL: 1799, XXL: 1999 },
      includes: ["luxuryDaytime", "drone", "realTwilight"],
      featured: true,
      deliverables: "Photos & twilight within 24 hours · Property website included",
    },
    {
      id: "signature", name: "Signature",
      tagline: "More offers. Luxury photos, a cinematic video, and a property website that works across every platform buyers use.",
      price: 1999,
      priceTiers: { Tiny: 1999, Small: 2399, Medium: 2599, Large: 2899, XL: 3199, XXL: 3599 },
      includes: ["luxuryDaytime", "drone", "realTwilight", "luxuryCinematicVideo"],
      featured: false,
      deliverables: "Photos within 24 hrs · Video within 72 hrs · Property website included",
    },
  ];
}

function getDefaultAddons() {
  return [
    {
      id: "floorplans2d", name: "2D Floor Plans",
      description: "Measured floor plan with room dimensions accurate to 97%. Next-day delivery.",
      price: 120,
      priceTiers: { Tiny: 120, Small: 120, Medium: 150, Large: 180, XL: 220, XXL: 260 },
    },
    {
      id: "floorplans3d", name: "3D Floor Plan (includes 2D)",
      description: "Dimensional 3D layout with clean 2D floor plan included. Great for listing pages.",
      price: 220,
      priceTiers: { Tiny: 220, Small: 220, Medium: 250, Large: 280, XL: 320, XXL: 360 },
    },
    {
      id: "virtualTwilight", name: "Digital Twilight Images",
      description: "Warm curb appeal without rescheduling. 48-hour delivery. Priced per image.",
      price: 49,
    },
    {
      id: "agentOnCamera", name: "Agent On Camera",
      description: "On-camera intro or walkthrough filmed during your video session.",
      price: 299,
    },
    {
      id: "verticalVideoEdit", name: "Vertical Video Edit",
      description: "Vertical cut of your cinematic video optimized for Reels, TikTok, and Shorts. Must be booked with a video.",
      price: 99,
    },
    {
      id: "virtualStaging", name: "AI Virtual Staging",
      description: "Furnish empty rooms digitally with modern styles. Priced per image.",
      price: 39,
    },
    {
      id: "traditionalStaging", name: "Traditional Virtual Staging",
      description: "Designer-curated staging by our team — higher realism than AI. Priced per image.",
      price: 49,
    },
    {
      id: "grass", name: "Green Grass Enhancement",
      description: "Replaces dry or patchy lawns with lush, natural-looking grass. 48-hour delivery.",
      price: 79,
    },
    {
      id: "detailPhotos", name: "Detail Photo Set",
      description: "5–10 close-up architectural details and finishes that wide-angle shots miss.",
      price: 119,
    },
    {
      id: "propertySite", name: "Single Property Website",
      description: "All media and property info in one shareable, branded link.",
      price: 79,
    },
    {
      id: "propertyOutlines", name: "Property Outlines",
      description: "Boundary lines overlaid on drone media to define lot layout. Priced per image.",
      price: 39,
    },
    {
      id: "neighborhoodShots", name: "Neighborhood Shots",
      description: "5 curated photos of the surrounding area within 5 miles. Pulled from library or captured fresh.",
      price: 199,
    },
    {
      id: "sameDay", name: "Same Day Turnaround",
      description: "Photos by 8:30pm for shoots starting by 1:30pm.",
      price: 399,
    },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// TENANT CATALOG FETCHING (used in booking flow)
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING FORMS (tenant-configurable multi-form booking)
// ─────────────────────────────────────────────────────────────────────────────

// Normalize a stored form doc into the shape the booking flow expects, filling
// safe defaults so older/partial docs never break a step.
export function normalizeForm(id, data = {}) {
  const show = data.show || {};
  const steps = data.steps || {};
  return {
    id,
    slug:        data.slug || id,
    name:        data.name || "Booking",
    active:      data.active !== false,
    sortOrder:   data.sortOrder ?? 1e9,
    headline:    data.headline || "",
    intro:       data.intro || "",
    categoryKeys: Array.isArray(data.categoryKeys) ? data.categoryKeys : [],
    show: {
      packages:  show.packages  !== false,
      services:  show.services  !== false,
      addons:    show.addons    !== false,
      retainers: show.retainers !== false,
    },
    steps: {
      addons:   steps.addons   !== false,
      property: steps.property !== false,
      schedule: steps.schedule !== false,
    },
    propertyRequired: data.propertyRequired !== false,
    // When false, the Step-1 square-footage pricing gate is skipped so clients
    // browse packages right away; size (if the catalog prices by it) is then
    // collected on the property step. Defaults on (gate shown) for compatibility.
    requireSqft: data.requireSqft !== false,
    customFields: Array.isArray(data.customFields) ? data.customFields : [],
    agreement: {
      mode: ["tenant", "custom", "none"].includes(data.agreement?.mode) ? data.agreement.mode : "tenant",
      text: data.agreement?.text || "",
    },
    payment: {
      mode: ["default", "deposit", "full", "none"].includes(data.payment?.mode) ? data.payment.mode : "default",
      depositPercent: Math.min(100, Math.max(0, Number(data.payment?.depositPercent) || 50)),
    },
    // Per-form "Complimentary with every package" merchandising section. Purely
    // informational — never creates cart items, charges, scheduling or fulfillment.
    // Disabled by default for every existing and newly created form; items are
    // preserved when toggled off so re-enabling needs no re-entry.
    packageBenefits: normalizePackageBenefits(data.packageBenefits),
    // ── Per-form overrides of controls that used to live in Global Settings ──
    // Appearance / merchandising presentation (mode "inherit" = use the account
    // default storefront; "custom" = this form's own look).
    appearance: normalizeAppearance(data.appearance),
    // Inherit-aware booleans: null = inherit the tenant default, true/false =
    // an explicit per-form override. The read-time overlay (effectiveBookingConfig)
    // checks for null, not truthiness, so an intentional `false` is respected.
    enableApn:               inheritBool(data.enableApn),
    requireServiceArea:      inheritBool(data.requireServiceArea),
    requireScheduleApproval: inheritBool(data.requireScheduleApproval),
    autoConvertToListing:    inheritBool(data.autoConvertToListing),
    tipsEnabled:             inheritBool(data.tipsEnabled),
    // Checkout reassurance lines: "inherit" = use the account default trust lines;
    // "custom" = this form's own lines (empty list hides the section entirely).
    reassurance: normalizeReassurance(data.reassurance),
    // Optional "Property Preparation Guide" surfaced on the confirmation page and
    // in the customer confirmation email. Only shown when enabled with a URL.
    prepGuide: normalizePrepGuide(data.prepGuide),
  };
}

// Per-form Property Preparation Guide (After Booking). Disabled by default; a link
// (PDF or external URL) with an optional custom button label and description. Only
// surfaced to the customer when `enabled` is true AND a non-empty `url` is present.
export function normalizePrepGuide(raw) {
  const g = raw && typeof raw === "object" ? raw : {};
  const url = typeof g.url === "string" ? g.url.trim() : "";
  return {
    enabled: g.enabled === true && !!url,
    url,
    label: typeof g.label === "string" ? g.label.trim().slice(0, 80) : "",
    description: typeof g.description === "string" ? g.description.trim().slice(0, 300) : "",
  };
}

// Inherit-aware boolean for per-form overrides. `null`/`undefined` → null (inherit
// the tenant default); anything else coerces to a strict boolean override. Using
// `== null` catches both null and undefined while preserving a stored `false`.
function inheritBool(v) {
  return v == null ? null : v === true;
}

// Per-form storefront appearance. `mode: "inherit"` (default) means the form uses
// the account-level storefront defaults; "custom" means these values apply to this
// form only. Field defaults mirror the premium rendering defaults in Step1Client
// and the former tenant-level AppearanceModal, so an inheriting form is unchanged.
export function normalizeAppearance(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  return {
    mode:             a.mode === "custom" ? "custom" : "inherit",
    contentWidth:     a.contentWidth ?? 1200,       // number or "full"
    packageColumns:   Math.max(1, Math.min(4, Number(a.packageColumns) || 2)),
    serviceColumns:   Math.max(1, Math.min(4, Number(a.serviceColumns) || 3)),
    imageRatio:       (typeof a.imageRatio === "string" && a.imageRatio.match(/^\d+\s*\/\s*\d+$/)) ? a.imageRatio : "16/9",
    imagePlacement:   a.imagePlacement === "inset" ? "inset" : "edge",
    grouping:         a.grouping         !== false,
    showDescriptions: a.showDescriptions !== false,
    featuredBadges:   a.featuredBadges   !== false,
    stickySummary:    a.stickySummary    !== false,
    responsiveMobile: a.responsiveMobile !== false,
    showSavings:      a.showSavings       !== false,
    showPackageImages:a.showPackageImages !== false,
    servicesExpanded: a.servicesExpanded  === true,
  };
}

// Per-form checkout reassurance lines. "inherit" = account default trust lines;
// "custom" = this form's own lines (an empty list means "show none").
export function normalizeReassurance(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const lines = Array.isArray(r.lines)
    ? r.lines.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean).slice(0, 5)
    : [];
  return { mode: r.mode === "custom" ? "custom" : "inherit", lines };
}

// Resolve a tenant's booking config against a single form's per-form overrides,
// producing the EFFECTIVE config the public/embedded booking flow should use.
// Consumers keep reading `catalog.bookingConfig.*` unchanged — this is where the
// global → per-form migration happens at read time. Intentional `false` values are
// honored (we test `!= null`, never truthiness). With no form (the default booking
// page), the raw tenant config is returned untouched.
export function effectiveBookingConfig(bookingConfig, form) {
  const bc = bookingConfig && typeof bookingConfig === "object" ? bookingConfig : {};
  if (!form) return bookingConfig;
  const eff = { ...bc };
  const pick = (formVal, globalVal) => (formVal == null ? globalVal : formVal);

  // Appearance / merchandising — only overlay when the form opts into "custom".
  const ap = form.appearance || {};
  if (ap.mode === "custom") {
    eff.storefront = {
      ...(bc.storefront || {}),
      contentWidth:     ap.contentWidth,
      packageColumns:   ap.packageColumns,
      serviceColumns:   ap.serviceColumns,
      imageRatio:       ap.imageRatio,
      imagePlacement:   ap.imagePlacement,
      grouping:         ap.grouping,
      showDescriptions: ap.showDescriptions,
      featuredBadges:   ap.featuredBadges,
      stickySummary:    ap.stickySummary,
      responsiveMobile: ap.responsiveMobile,
    };
    eff.showSavings        = ap.showSavings;
    eff.showPackageImages  = ap.showPackageImages;
    eff.servicesExpanded   = ap.servicesExpanded;
  }

  // Retainers: the form's Product Types toggle (show.retainers) is the single
  // source of truth for a form-based booking (the legacy global toggle is retired).
  eff.showRetainers = form.show?.retainers !== false;

  // Property intake
  eff.enableApn          = pick(form.enableApn, bc.enableApn);
  eff.requireServiceArea = pick(form.requireServiceArea, bc.requireServiceArea);

  // Schedule + after-booking workflow
  eff.requireScheduleApproval = pick(form.requireScheduleApproval, bc.requireScheduleApproval);
  eff.autoConvertToListing    = pick(form.autoConvertToListing, bc.autoConvertToListing);

  // Checkout
  eff.tipsEnabled = pick(form.tipsEnabled, bc.tipsEnabled);
  if (form.reassurance?.mode === "custom") {
    eff.trustBadges = Array.isArray(form.reassurance.lines) ? form.reassurance.lines : [];
  }

  return eff;
}

// Allowed outline-icon keys for the Complimentary Benefits section. Kept in sync
// with components/booking/BenefitIcon.js (shared renderer) and the forms-route
// sanitizer. Unknown keys fall back to "sparkles" at render time.
export const BENEFIT_ICON_KEYS = [
  "globe", "map", "images", "image", "folder-open", "clock",
  "camera", "video", "home", "star", "check-circle", "sparkles",
  "ruler", "sun", "calendar", "download", "shield", "award", "zap", "heart",
];

export function normalizePackageBenefits(raw) {
  const b = raw && typeof raw === "object" ? raw : {};
  const items = Array.isArray(b.items) ? b.items : [];
  return {
    enabled: b.enabled === true,
    heading: typeof b.heading === "string" ? b.heading : "",
    subtitle: typeof b.subtitle === "string" ? b.subtitle : "",
    items: items.slice(0, 12).map((it, i) => ({
      id: String(it?.id || `b${i}`),
      icon: BENEFIT_ICON_KEYS.includes(it?.icon) ? it.icon : "sparkles",
      title: typeof it?.title === "string" ? it.title : "",
      description: typeof it?.description === "string" ? it.description : "",
    })).filter((it) => it.title || it.description),
  };
}

/** Fetch one active booking form for a tenant by its slug (public — booking flow). */
export async function getTenantForm(tenantId, formSlug) {
  if (!formSlug) return null;
  const snap = await adminDb
    .collection("tenants").doc(tenantId)
    .collection("bookingForms")
    .where("slug", "==", formSlug)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  const form = normalizeForm(doc.id, doc.data());
  if (!form.active) return null;
  return deepSerialize(form);
}

/** List all booking forms for a tenant (dashboard). Includes inactive. */
export async function listTenantForms(tenantId) {
  const snap = await adminDb
    .collection("tenants").doc(tenantId)
    .collection("bookingForms")
    .get();
  return snap.docs
    .map((d) => normalizeForm(d.id, d.data()))
    .sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name))
    .map((f) => deepSerialize(f));
}

/** True if another form in this tenant already uses `slug`. */
export async function formSlugTaken(tenantId, slug, excludeFormId = null) {
  const snap = await adminDb
    .collection("tenants").doc(tenantId)
    .collection("bookingForms")
    .where("slug", "==", slug)
    .limit(2)
    .get();
  return snap.docs.some((d) => d.id !== excludeFormId);
}

// Filter a catalog's product arrays to those a form exposes. A form with no
// categoryKeys shows the whole catalog; otherwise ONLY products whose
// categories intersect the form's selected categories are shown (untagged
// products are excluded — a form that picks categories is explicitly scoping
// itself). Type-level `show` toggles can hide a whole product type.
function filterCatalogForForm(lists, form) {
  if (!form) return lists;
  const keys = form.categoryKeys || [];
  const matches = (item) => {
    if (keys.length === 0) return true;
    const cats = Array.isArray(item.categories) ? item.categories : [];
    return cats.some((c) => keys.includes(c));
  };
  const show = form.show || {};
  return {
    packages:  show.packages  === false ? [] : lists.packages.filter(matches),
    services:  show.services  === false ? [] : lists.services.filter(matches),
    addons:    show.addons    === false ? [] : lists.addons.filter(matches),
    retainers: show.retainers === false ? [] : lists.retainers.filter(matches),
  };
}

export async function getTenantCatalog(tenantId, formConfig = null) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  const [tenantDoc, pkgSnap, svcSnap, addonSnap, retainerSnap] = await Promise.all([
    tenantRef.get(),
    tenantRef.collection("packages").get(),
    tenantRef.collection("services").get(),
    tenantRef.collection("addons").get(),
    tenantRef.collection("retainers").get(),
  ]);

  const tenantData    = tenantDoc.exists ? tenantDoc.data() : {};
  const pricingConfig = tenantData.pricingConfig  || null;
  const bookingConfig = tenantData.bookingConfig  || null;

  // Include photographers for agent selection if the feature is enabled
  let photographers = [];
  if (bookingConfig?.availability?.allowAgentPhotographerSelection) {
    const teamSnap = await tenantRef.collection("team").get();
    photographers = teamSnap.docs
      .map((d) => ({ id: d.id, name: d.data().name, color: d.data().color || null, photoUrl: d.data().photoUrl || null, role: d.data().role || "photographer", active: d.data().active !== false }))
      .filter((m) => m.name && m.active && (!m.role || m.role === "photographer"));
  }

  // Respect the studio's chosen display order (sortOrder), then fall back to
  // creation time for any items that predate ordering.
  const byOrder = (a, b) => {
    const ao = a.sortOrder ?? 1e9, bo = b.sortOrder ?? 1e9;
    if (ao !== bo) return ao - bo;
    // Deterministic fallback when no explicit order is assigned yet: creation
    // time, then name. Keeps cards in a stable sequence instead of arbitrary
    // Firestore document order. (Assign an order by dragging in Products.)
    const ac = a.createdAt?._seconds ?? a.createdAt?.seconds ?? a.createdAt ?? 0;
    const bc = b.createdAt?._seconds ?? b.createdAt?.seconds ?? b.createdAt ?? 0;
    if (ac !== bc) return ac - bc;
    return String(a.name || "").localeCompare(String(b.name || ""));
  };

  // Resolve a package's included-service IDs to names using ALL services
  // (including inactive ones), so the booking page never shows raw IDs.
  const serviceNameById = {};
  svcSnap.docs.forEach((d) => { const s = d.data(); if (s?.id) serviceNameById[s.id] = s.name; });
  // Packages can also bundle add-ons as included deliverables — resolve those
  // names too so included add-ons show up alongside services (not dropped).
  addonSnap.docs.forEach((d) => { const a = d.data(); if (a?.id && !serviceNameById[a.id]) serviceNameById[a.id] = a.name; });
  // Canonical deliverable order (services, then add-ons, each in catalog order).
  // Package `includes` are sorted to this order so shared items keep a STABLE
  // position across grouped variants instead of following each package's own
  // (differing) includes array order.
  const deliverableOrder = new Map();
  [...svcSnap.docs.map((d) => d.data()), ...addonSnap.docs.map((d) => d.data())]
    .sort(byOrder)
    .forEach((it, i) => { if (it?.id && !deliverableOrder.has(it.id)) deliverableOrder.set(it.id, i); });
  const withIncludeNames = (p) => ({
    ...p,
    includeNames: (p.includes || [])
      .slice()
      .sort((a, b) => (deliverableOrder.get(a) ?? 1e9) - (deliverableOrder.get(b) ?? 1e9))
      .map((id) => serviceNameById[id])
      .filter(Boolean),
  });

  const addonList = addonSnap.docs.map((d) => d.data()).filter((a) => a.active !== false).sort(byOrder);

  // Only active products are offered on the public booking page — toggling a
  // product off in Products hides it everywhere clients book.
  const fullLists = {
    packages:  pkgSnap.docs.map((d) => d.data()).filter((p) => p.active !== false).map(withIncludeNames).sort(byOrder),
    services:  svcSnap.docs.map((d) => d.data()).filter((s) => s.active !== false).sort(byOrder),
    addons:    addonList,
    retainers: retainerSnap.docs.map((d) => d.data()).filter((r) => r.active !== false).sort(byOrder),
  };

  // When a booking form is active, restrict the catalog to the categories /
  // product types that form exposes. No form → full catalog (default flow).
  const lists = filterCatalogForForm(fullLists, formConfig);

  return deepSerialize({
    ...lists,
    pricingConfig,
    // Resolve the tenant booking config against this form's per-form overrides so
    // consumers read the effective (migrated) values. No form → raw tenant config.
    bookingConfig: formConfig ? effectiveBookingConfig(bookingConfig, formConfig) : bookingConfig,
    photographers,
    form: formConfig || null,
    // Public display name of the studio — used to brand customer-facing copy
    // (e.g. the SMS-consent sender) with the business, never "KyoriaOS".
    businessName: tenantData.businessName || null,
    country:  tenantData.country  || "US",
    tempUnit: tenantData.tempUnit || "F",
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PRICING CALCULATION (tenant-catalog-aware)
// ─────────────────────────────────────────────────────────────────────────────

export function calculateTenantPrice(packageId, serviceIds, addonIds, travelFee = 0, catalog) {
  const { packages, services, addons } = catalog;

  let base = 0;
  if (packageId) {
    const pkg = packages.find((p) => p.id === packageId);
    base = pkg ? pkg.price : 0;
  } else {
    base = serviceIds.reduce((sum, id) => {
      const svc = services.find((s) => s.id === id);
      return sum + (svc ? svc.price : 0);
    }, 0);
  }

  const addonTotal = addonIds.reduce((sum, id) => {
    const addon = addons.find((a) => a.id === id);
    return sum + (addon ? addon.price : 0);
  }, 0);

  const subtotal = base + addonTotal + travelFee;
  const deposit  = Math.round(subtotal * 0.5 * 100) / 100;
  const balance  = subtotal - deposit;

  return { base, addonTotal, travelFee, subtotal, deposit, balance };
}

// ─────────────────────────────────────────────────────────────────────────────
// SUBSCRIPTION PLAN LIMITS
// ─────────────────────────────────────────────────────────────────────────────

export const PLANS = {
  solo:    { name: "Solo",   price: 39,  activeListings: 15,  teamMembers: 1,   sms: false },
  studio:  { name: "Studio", price: 89,  activeListings: 50,  teamMembers: 5,   sms: true  },
  pro:     { name: "Pro",    price: 179, activeListings: 125, teamMembers: 15,  sms: true  },
  scale:   { name: "Scale",  price: 349, activeListings: 300, teamMembers: 999, sms: true  },
  starter: { name: "Solo",   price: 39,  activeListings: 15,  teamMembers: 1,   sms: false },
};
