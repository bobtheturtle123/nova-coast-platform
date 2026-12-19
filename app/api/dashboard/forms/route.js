import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { v4 as uuidv4 } from "uuid";
import { stripTags } from "@/lib/rateLimit";
import { toSlug, formSlugTaken, normalizeForm, deepSerialize, BENEFIT_ICON_KEYS } from "@/lib/tenants";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member" };
  } catch { return null; }
}

const FIELD_TYPES = ["text", "textarea", "select", "number", "checkbox", "phone", "email"];

function sanitizeCustomFields(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 30).map((f) => {
    const type = FIELD_TYPES.includes(f?.type) ? f.type : "text";
    const field = {
      id:       stripTags(String(f?.id || uuidv4().slice(0, 8))).slice(0, 40) || uuidv4().slice(0, 8),
      label:    stripTags(String(f?.label || "")).slice(0, 120),
      type,
      required: !!f?.required,
    };
    if (type === "select") {
      field.options = Array.isArray(f?.options)
        ? f.options.map((o) => stripTags(String(o)).slice(0, 80)).filter(Boolean).slice(0, 30)
        : [];
      field.display = f?.display === "dropdown" ? "dropdown" : "options";
    }
    return field;
  }).filter((f) => f.label);
}

// Per-form Complimentary Benefits merchandising config. Whitelists/clamps every
// field; disabled by default; preserves items regardless of the enabled flag.
function sanitizePackageBenefits(raw) {
  const b = raw && typeof raw === "object" ? raw : {};
  const items = Array.isArray(b.items) ? b.items : [];
  return {
    enabled: b.enabled === true,
    heading: stripTags(String(b.heading || "")).slice(0, 120),
    subtitle: stripTags(String(b.subtitle || "")).slice(0, 200),
    items: items.slice(0, 12).map((it, i) => ({
      id: stripTags(String(it?.id || `b${i}`)).slice(0, 40) || `b${i}`,
      icon: BENEFIT_ICON_KEYS.includes(it?.icon) ? it.icon : "sparkles",
      title: stripTags(String(it?.title || "")).slice(0, 80),
      description: stripTags(String(it?.description || "")).slice(0, 160),
    })).filter((it) => it.title || it.description),
  };
}

// Inherit-aware boolean: null/undefined → null (inherit the tenant default);
// anything else → strict boolean override. Mirrors inheritBool in lib/tenants.
function triBool(v) {
  return v == null ? null : v === true;
}

// Per-form storefront appearance. Clamps every value; "inherit" is the default so
// an untouched form keeps the account-level look.
function sanitizeAppearance(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const cw = a.contentWidth === "full" ? "full" : Math.max(640, Math.min(1600, Number(a.contentWidth) || 1200));
  return {
    mode:             a.mode === "custom" ? "custom" : "inherit",
    contentWidth:     cw,
    packageColumns:   Math.max(1, Math.min(4, Math.round(Number(a.packageColumns) || 2))),
    serviceColumns:   Math.max(1, Math.min(4, Math.round(Number(a.serviceColumns) || 3))),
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

// Per-form Property Preparation Guide link (After Booking). Only an http(s) URL is
// accepted; anything else disables the guide. Enabled requires a valid URL.
function sanitizePrepGuide(raw) {
  const g = raw && typeof raw === "object" ? raw : {};
  let url = stripTags(String(g.url || "")).trim().slice(0, 2000);
  if (url && !/^https?:\/\//i.test(url)) url = "";
  return {
    enabled: g.enabled === true && !!url,
    url,
    label: stripTags(String(g.label || "")).slice(0, 80).trim(),
    description: stripTags(String(g.description || "")).slice(0, 300).trim(),
  };
}

// Per-form checkout reassurance lines.
function sanitizeReassurance(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const lines = Array.isArray(r.lines)
    ? r.lines.map((x) => stripTags(String(x || "")).slice(0, 90).trim()).filter(Boolean).slice(0, 5)
    : [];
  return { mode: r.mode === "custom" ? "custom" : "inherit", lines };
}

// Build a stored form doc from a request body. Mirrors normalizeForm's shape but
// strips/clamps every field so nothing untrusted lands in Firestore.
function sanitizeForm(body) {
  const show = body.show || {};
  const steps = body.steps || {};
  const agMode = ["tenant", "custom", "none"].includes(body.agreement?.mode) ? body.agreement.mode : "tenant";
  // "default" = inherit the tenant's Settings → Booking & deposit config at
  // booking time (no per-form override). Keeps the deposit % in one place.
  const payMode = ["default", "deposit", "full", "none"].includes(body.payment?.mode) ? body.payment.mode : "default";
  return {
    name:        stripTags(String(body.name || "")).slice(0, 80) || "Booking",
    active:      body.active !== false,
    sortOrder:   Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 1e9,
    headline:    stripTags(String(body.headline || "")).slice(0, 160),
    intro:       stripTags(String(body.intro || "")).slice(0, 600),
    categoryKeys: Array.isArray(body.categoryKeys)
      ? [...new Set(body.categoryKeys.map((s) => stripTags(String(s)).slice(0, 40)).filter(Boolean))].slice(0, 40)
      : [],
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
    propertyRequired: body.propertyRequired !== false,
    requireSqft: body.requireSqft !== false,
    customFields: sanitizeCustomFields(body.customFields),
    agreement: { mode: agMode, text: stripTags(String(body.agreement?.text || "")).slice(0, 20000) },
    payment: {
      mode: payMode,
      depositPercent: Math.min(100, Math.max(0, Math.round(Number(body.payment?.depositPercent) || 50))),
    },
    packageBenefits: sanitizePackageBenefits(body.packageBenefits),
    // Per-form overrides migrated out of Global Settings (see lib/tenants
    // effectiveBookingConfig). Inherit-aware so intentional false survives.
    appearance:              sanitizeAppearance(body.appearance),
    enableApn:               triBool(body.enableApn),
    requireServiceArea:      triBool(body.requireServiceArea),
    requireScheduleApproval: triBool(body.requireScheduleApproval),
    autoConvertToListing:    triBool(body.autoConvertToListing),
    tipsEnabled:             triBool(body.tipsEnabled),
    reassurance:             sanitizeReassurance(body.reassurance),
    prepGuide:               sanitizePrepGuide(body.prepGuide),
  };
}

// GET /api/dashboard/forms — list all forms (incl. inactive) for the tenant
export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const snap = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookingForms").get();

  const forms = snap.docs
    .map((d) => normalizeForm(d.id, d.data()))
    .sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name))
    .map((f) => deepSerialize(f));

  return Response.json({ forms });
}

// POST /api/dashboard/forms — create or update a form
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Insufficient permissions to manage forms" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const id = body.id || uuidv4().replace(/-/g, "").slice(0, 16);

  // Slug: explicit, else from name. Unique within the tenant.
  let slug = toSlug(String(body.slug || body.name || "form"));
  if (!slug) slug = `form-${id.slice(0, 6)}`;
  if (await formSlugTaken(ctx.tenantId, slug, id)) {
    slug = `${slug}-${id.slice(0, 4)}`;
  }

  const now = new Date();
  const ref = adminDb.collection("tenants").doc(ctx.tenantId).collection("bookingForms").doc(id);
  const existing = await ref.get();

  const data = {
    id,
    slug,
    ...sanitizeForm(body),
    createdAt: existing.exists ? (existing.data().createdAt || now) : now,
    updatedAt: now,
  };

  await ref.set(data, { merge: true });

  return Response.json({ form: deepSerialize(normalizeForm(id, data)) });
}
