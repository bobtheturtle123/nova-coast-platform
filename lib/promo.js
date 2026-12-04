// Discount math + validation for tenant promo codes, shared by the dashboard
// validate endpoint and the manual-booking create route so the two can never
// drift apart. Promo `type` is "flat" (dollars off) or "percent".

export function computePromoDiscount(promo, subtotal) {
  const sub = Number(subtotal) || 0;
  const value = Number(promo?.value) || 0;
  if (promo?.type === "flat") return Math.min(value, sub);
  // percent — round to cents, never more than the subtotal
  return Math.min(sub, Math.round((sub * value) / 100 * 100) / 100);
}

// ── Product-scoped restriction ───────────────────────────────────────────────
// A promo may be limited to ONE product (a single package, service, or add-on).
// `productType` is "package" | "service" | "addon"; `productId` is its catalog
// id. When set, the discount is computed against ONLY that product's price and
// applies only when the product is in the order — so a "100% off" code zeroes
// out that one item, never the whole cart. Unrestricted promos ignore this and
// keep discounting the subtotal exactly as before.
export const PROMO_PRODUCT_TYPES = ["package", "service", "addon"];

export function isProductScoped(promo) {
  return !!(promo?.productId && PROMO_PRODUCT_TYPES.includes(promo?.productType));
}

// `items`: [{ type: "package"|"service"|"addon", id, amount }]. Returns
// { ok, base } — the dollar amount the discount applies to — or { ok:false,
// error } when the required product isn't in the order. For unrestricted
// promos (or when no items are supplied) the base is the subtotal, preserving
// legacy behavior for callers that don't pass a cart.
export function promoDiscountBase(promo, subtotal, items) {
  const sub = Number(subtotal) || 0;
  if (!isProductScoped(promo)) return { ok: true, base: sub };
  if (items == null) return { ok: true, base: sub, pending: true };
  const match = (items || []).find(
    (it) => it && it.type === promo.productType && String(it.id) === String(promo.productId)
  );
  if (!match) return { ok: false, error: "This code only applies to a specific product that isn't in your order" };
  return { ok: true, base: Math.max(0, Number(match.amount) || 0) };
}

// Returns { ok: true, discount } or { ok: false, error }. Never throws.
// `now` is injectable for tests; expiry treats unparseable dates as expired.
export function validatePromo(promo, subtotal, { now = new Date(), items = null } = {}) {
  if (!promo) return { ok: false, error: "Promo code not found" };
  if (!promo.active) return { ok: false, error: "This promo code is inactive" };

  if (promo.expiresAt) {
    const e = new Date(promo.expiresAt?.toDate?.() || promo.expiresAt);
    if (isNaN(e) || e < now) return { ok: false, error: "This promo code has expired" };
  }
  if (promo.usageLimit > 0 && (promo.usageCount || 0) >= promo.usageLimit) {
    return { ok: false, error: "This promo code has reached its usage limit" };
  }
  const sub = Number(subtotal) || 0;
  if (promo.minOrder > 0 && sub < promo.minOrder) {
    return { ok: false, error: `This code requires a minimum order of $${promo.minOrder}` };
  }
  // Product scope — only enforced when the caller supplies the cart `items`.
  const scope = promoDiscountBase(promo, sub, items);
  if (!scope.ok) return { ok: false, error: scope.error };
  return { ok: true, discount: computePromoDiscount(promo, scope.base) };
}

// ── Client-history restrictions ────────────────────────────────────────────
// `firstTimeOnly`  — the email must have NO prior (non-cancelled) booking.
// `returningOnly`  — the email must have AT LEAST ONE prior (non-cancelled)
//                    booking (e.g. a thank-you credit for existing clients).
// Both are enforced server-side when the booking is created. The public
// review step validates before the client has entered an email, so there
// the check is deferred (ok + pending) rather than skipped.
const DEAD_STATUSES = new Set(["cancelled", "canceled", "declined", "deleted"]);

export function clientEligibility(promo, priorBookings) {
  if (!promo?.firstTimeOnly && !promo?.returningOnly) return { ok: true };
  if (priorBookings == null) return { ok: true, pending: true };
  const prior = priorBookings.filter((b) => !DEAD_STATUSES.has(String(b?.status || "").toLowerCase()));
  if (promo.firstTimeOnly && prior.length > 0) {
    return { ok: false, error: "This code is valid for first-time clients only" };
  }
  if (promo.returningOnly && prior.length === 0) {
    return { ok: false, error: "This code is reserved for existing clients" };
  }
  return { ok: true };
}

// Prior bookings for an email under a tenant. Emails are stored as typed, so
// match both the raw and lower-cased form. Returns null when no email given.
export async function loadPriorBookings(tenantRef, email) {
  const raw = String(email || "").trim();
  if (!raw) return null;
  const forms = [...new Set([raw, raw.toLowerCase()])];
  const snap = await tenantRef.collection("bookings").where("clientEmail", "in", forms).limit(25).get();
  return snap.docs.map((d) => ({ id: d.id, status: d.data().status }));
}
