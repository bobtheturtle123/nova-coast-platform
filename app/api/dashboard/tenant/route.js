import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { isSuperAdminEmail, isFeeExemptTenantId } from "@/lib/plans";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member", email: decoded.email || "" };
  } catch { return null; }
}

export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let doc;
  try {
    doc = await adminDb.collection("tenants").doc(ctx.tenantId).get();
  } catch (err) {
    // Firestore is unavailable (e.g. the daily read quota is exhausted, or a
    // transient backend outage). Return 503 so the client shows a retry screen.
    // This MUST NOT be read as "no subscription" — an existing customer must
    // never be routed to the purchase page because the database was unreachable.
    console.error("[tenant] Firestore read failed:", err?.code || err?.message || err);
    return Response.json({ error: "Service temporarily unavailable", code: "DB_UNAVAILABLE" }, { status: 503 });
  }
  if (!doc.exists) return Response.json({ error: "Not found" }, { status: 404 });

  // Include the doc id so the client's isUnlimitedTenant() can match the
  // immutable fee-exempt tenant-id exemption (isFeeExemptTenantId). Without the
  // id that branch is dead on the client, which caused the owner/fee-exempt
  // tenant to be bounced to /auth/plan on every sign-in.
  let tenant = { id: doc.id, ...doc.data() };

  // Owner / super-admin / fee-exempt accounts get the free lifetime unlimited
  // plan. Stamp it on the doc (once) keyed off the authenticated email OR the
  // immutable fee-exempt tenant id, so every limit check and the UI see
  // "unlimited" regardless of what was stored at signup or whether the token
  // carried an email claim.
  if ((isSuperAdminEmail(ctx.email) || ctx.role === "superadmin" || isFeeExemptTenantId(ctx.tenantId)) &&
      (tenant.unlimited !== true || tenant.permanentPlan !== "scale")) {
    try {
      await doc.ref.update({ unlimited: true, permanentPlan: "scale" });
      tenant = { ...tenant, unlimited: true, permanentPlan: "scale" };
    } catch { /* non-fatal */ }
  }

  return Response.json({ tenant });
}

// Allowed top-level tenant settings fields that can be updated via this route
const PATCHABLE_FIELDS = new Set(["emailTemplate", "smsSettings", "calendarBlockSync", "productCategories", "portalBookingFormSlug"]);

// The booking-form slug the agent/client portal's "Book New Shoot" button routes
// to. Slugified; empty string clears it (portal falls back to the default flow).
function sanitizeFormSlug(raw) {
  return String(raw || "").toLowerCase().trim()
    .replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").slice(0, 60);
}

// Storefront appearance (booking-flow Services step). Stored at
// bookingConfig.storefront and written with a dotted-path update so the other
// bookingConfig keys (deposit, availability, payment, etc.) are never touched.
// Every value is clamped/whitelisted; unknown keys are dropped. All fields are
// optional — an absent key keeps the storefront's premium default at render.
function sanitizeStorefront(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  const bool = (v) => v !== false; // default-on semantics
  if ("contentWidth" in raw) {
    const n = Number(raw.contentWidth);
    out.contentWidth = raw.contentWidth === "full" ? "full"
      : [900, 1200, 1440].includes(n) ? n : 1200;
  }
  if ("packageColumns" in raw) out.packageColumns = Math.max(1, Math.min(4, Math.round(Number(raw.packageColumns)) || 2));
  if ("serviceColumns" in raw) out.serviceColumns = Math.max(1, Math.min(4, Math.round(Number(raw.serviceColumns)) || 3));
  if ("imageRatio" in raw)     out.imageRatio = ["16/9", "4/3", "1/1", "21/9"].includes(String(raw.imageRatio)) ? String(raw.imageRatio) : "16/9";
  if ("imagePlacement" in raw) out.imagePlacement = raw.imagePlacement === "inset" ? "inset" : "edge";
  if ("grouping" in raw)         out.grouping = bool(raw.grouping);
  if ("showDescriptions" in raw) out.showDescriptions = bool(raw.showDescriptions);
  if ("featuredBadges" in raw)   out.featuredBadges = bool(raw.featuredBadges);
  if ("stickySummary" in raw)    out.stickySummary = bool(raw.stickySummary);
  if ("responsiveMobile" in raw) out.responsiveMobile = bool(raw.responsiveMobile);
  return out;
}

// Booking-form product categories: [{ key, label }]. Keys are slugified and
// de-duplicated; labels are plain text.
function sanitizeCategories(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const c of raw) {
    const label = String(c?.label || "").replace(/<[^>]*>/g, "").trim().slice(0, 60);
    let key = String(c?.key || label).toLowerCase().trim()
      .replace(/[^a-z0-9\s-]/g, "").replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 40);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: label || key });
    if (out.length >= 40) break;
  }
  return out;
}

export async function PATCH(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Insufficient permissions" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const update = {};
  for (const [k, v] of Object.entries(body)) {
    if (!PATCHABLE_FIELDS.has(k)) continue;
    if (k === "productCategories")           update[k] = sanitizeCategories(v);
    else if (k === "portalBookingFormSlug")  update[k] = sanitizeFormSlug(v);
    else                                     update[k] = v;
  }
  // Storefront appearance is written as a nested bookingConfig.storefront field
  // (dotted path) so no sibling bookingConfig setting is overwritten.
  if ("storefrontAppearance" in body) {
    const sf = sanitizeStorefront(body.storefrontAppearance);
    if (sf) update["bookingConfig.storefront"] = sf;
  }
  if (Object.keys(update).length === 0) {
    return Response.json({ error: "No valid fields to update" }, { status: 400 });
  }

  await adminDb.collection("tenants").doc(ctx.tenantId).update(update);
  return Response.json({ ok: true });
}
