import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { v4 as uuidv4 } from "uuid";
import { stripTags } from "@/lib/rateLimit";
import { stripe } from "@/lib/stripe";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member" };
  } catch { return null; }
}

const ALLOWED_TYPES = ["packages", "services", "addons", "retainers"];

// GET /api/dashboard/products?type=packages
export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const type = new URL(req.url).searchParams.get("type");
  if (!ALLOWED_TYPES.includes(type)) {
    return Response.json({ error: "Invalid type" }, { status: 400 });
  }

  const snap = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection(type)
    .get();

  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return Response.json({ items });
}

// POST /api/dashboard/products?type=packages  — create or update item
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Insufficient permissions to manage products" }, { status: 403 });
  }

  const type = new URL(req.url).searchParams.get("type");
  if (!ALLOWED_TYPES.includes(type)) {
    return Response.json({ error: "Invalid type" }, { status: 400 });
  }

  const body = await req.json();
  const id   = body.id || uuidv4().replace(/-/g, "").slice(0, 16);

  const item = sanitizeItem(body, type);
  item.id = id;

  // For retainers, create Stripe Product + recurring Price
  if (type === "retainers" && process.env.STRIPE_SECRET_KEY) {
    try {
      const { interval, interval_count } = stripeInterval(item.billingInterval);
      const stripeProduct = await stripe.products.create({
        name:        item.name,
        description: item.description || undefined,
        metadata:    { tenantId: ctx.tenantId, productId: id },
      });
      const stripePrice = await stripe.prices.create({
        product:    stripeProduct.id,
        unit_amount: Math.round(item.price * 100),
        currency:   "usd",
        recurring:  { interval, interval_count },
        metadata:   { tenantId: ctx.tenantId, productId: id },
      });
      item.stripeProductId = stripeProduct.id;
      item.stripePriceId   = stripePrice.id;
    } catch (e) {
      console.error("Stripe retainer create failed:", e.message);
    }
  }

  await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection(type).doc(id)
    .set(item);

  return Response.json({ item });
}

function stripeInterval(billingInterval) {
  if (billingInterval === "year")    return { interval: "year",  interval_count: 1 };
  if (billingInterval === "quarter") return { interval: "month", interval_count: 3 };
  return { interval: "month", interval_count: 1 };
}

// Whitelist quantity options → [{ label, price }]. Drops empty rows; null if none.
function sanitizeQuantityOptions(raw) {
  if (!Array.isArray(raw)) return null;
  const opts = raw
    .map((o) => ({
      label: stripTags(String(o?.label || "")).slice(0, 60),
      price: Math.max(0, Number(o?.price) || 0),
    }))
    .filter((o) => o.label || o.price > 0)
    .slice(0, 20);
  return opts.length ? opts : null;
}

function sanitizeItem(body, type) {
  const base = {
    name:        stripTags(body.name        || "").slice(0, 100),
    // Short customer-facing storefront name (§4) + marketing summary (§8).
    // Presentation only; internal `name` and the product id are preserved.
    displayName: stripTags(body.displayName || "").slice(0, 80),
    summary:     stripTags(body.summary     || "").slice(0, 300),
    description: stripTags(body.description || "").slice(0, 20000),
    price:       Number(body.price)  || 0,
    active:      body.active !== false,
    featured:    !!body.featured,
    isTwilight:  !!(type !== "addons" && body.isTwilight),
    mediaUrls: Array.isArray(body.mediaUrls)
      ? body.mediaUrls.filter((u) => typeof u === "string" && u.startsWith("https://")).slice(0, 20)
      : [],
    thumbnailUrl: (
      typeof body.thumbnailUrl === "string" && body.thumbnailUrl.startsWith("https://")
        ? body.thumbnailUrl
        : (Array.isArray(body.mediaUrls) && typeof body.mediaUrls[0] === "string" && body.mediaUrls[0].startsWith("https://")
            ? body.mediaUrls[0]
            : "")
    ),
    // Booking-form categories this product belongs to (keys defined on the
    // tenant). Used to scope which products appear in each custom form.
    categories: Array.isArray(body.categories)
      ? [...new Set(body.categories.map((s) => stripTags(String(s)).slice(0, 60)).filter(Boolean))].slice(0, 30)
      : [],
    assignedPhotographers: Array.isArray(body.assignedPhotographers)
      ? body.assignedPhotographers.map((s) => String(s).slice(0, 100)).slice(0, 50)
      : [],
    payRate: (body.payRate !== null && body.payRate !== undefined && body.payRate !== "")
      ? Math.max(0, Number(body.payRate) || 0)
      : null,
    payRateTiers: (body.payRateTiers && typeof body.payRateTiers === "object" && Object.keys(body.payRateTiers).length > 0)
      ? Object.fromEntries(
          Object.entries(body.payRateTiers)
            .filter(([k]) => typeof k === "string" && k.length <= 50)
            .map(([k, v]) => [k, Math.max(0, Number(v) || 0)])
        )
      : null,
    priceTiers: (body.priceTiers && typeof body.priceTiers === "object" && Object.keys(body.priceTiers).length > 0)
      ? Object.fromEntries(
          Object.entries(body.priceTiers)
            .filter(([k]) => typeof k === "string" && k.length <= 50)
            .map(([k, v]) => [k, Math.max(0, Number(v) || 0)])
        )
      : null,
  };

  // Quantity fixed-price options (e.g. "1 Photo — $40", "3 Photos — $100").
  // When present, these are the SOLE pricing source (sqft tiers are ignored),
  // so they're mutually exclusive with priceTiers.
  base.quantityOptions = sanitizeQuantityOptions(body.quantityOptions);
  if (base.quantityOptions) {
    base.priceTiers = null;
    // Keep flat price synced to the first option so "from" prices / any
    // non-option-aware path still show a sensible number.
    base.price = Number(base.quantityOptions[0].price) || base.price || 0;
  }

  base.duration = (body.duration !== null && body.duration !== undefined && body.duration !== "")
    ? Math.max(0, Math.round(Number(body.duration) || 0))
    : null;

  base.durationTiers = (body.durationTiers && typeof body.durationTiers === "object" && Object.keys(body.durationTiers).length > 0)
    ? Object.fromEntries(
        Object.entries(body.durationTiers)
          .filter(([k]) => typeof k === "string" && k.length <= 50)
          .map(([k, v]) => [k, Math.max(0, Math.round(Number(v) || 0))])
      )
    : null;

  // Package-specific
  if (type === "packages") {
    base.tagline      = stripTags(body.tagline     || "").slice(0, 200);
    base.deliverables = stripTags(body.deliverables || "").slice(0, 300);
    base.includes     = Array.isArray(body.includes)
      ? body.includes.map((s) => stripTags(String(s)).slice(0, 100))
      : [];
    // Storefront variant grouping: packages sharing a group key merge into one
    // card with a variant selector. Presentation only — never alters pricing or
    // which product a booking resolves to.
    base.group       = stripTags(String(body.group       || "")).slice(0, 60);
    base.groupLabel  = stripTags(String(body.groupLabel  || "")).slice(0, 80);
    base.optionLabel = stripTags(String(body.optionLabel || "")).slice(0, 60);
  }

  // Add-on specific
  if (type === "addons") {
    base.showWith = Array.isArray(body.showWith)
      ? body.showWith.map((s) => String(s).slice(0, 100)).slice(0, 50)
      : [];
  }

  // Retainer-specific
  if (type === "retainers") {
    const allowed = ["month", "quarter", "year"];
    base.billingInterval = allowed.includes(body.billingInterval) ? body.billingInterval : "month";
    base.recurring = true;
    base.priceTiers = null;
    base.quantityOptions = null; // recurring plans use a single flat price
  }

  return base;
}
