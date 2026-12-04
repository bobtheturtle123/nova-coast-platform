import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { rateLimit } from "@/lib/rateLimit";
import { safeDate } from "@/lib/dateUtils";
import { clientEligibility, loadPriorBookings, promoDiscountBase, isProductScoped } from "@/lib/promo";

// POST /api/[slug]/promo/validate
// Body: { code: string, subtotal: number }
// Returns: { valid, discount, type, value, finalTotal, message }
export async function POST(req, { params }) {
  // 10 attempts per IP per hour — prevents brute-force of promo codes
  const rl = await rateLimit(req, `promo-validate:${params.slug}`, 10, 3600);
  if (rl.limited) {
    return Response.json({ valid: false, message: "Too many attempts. Try again later." }, { status: 429 });
  }

  try {
    const { code, subtotal = 0, clientEmail = "", items = null } = await req.json();
    // `items`: [{ type:"package"|"service"|"addon", id, amount }] — used only to
    // scope a product-restricted code. Sanitized defensively.
    const cartItems = Array.isArray(items)
      ? items
          .filter((it) => it && typeof it === "object")
          .map((it) => ({ type: String(it.type || ""), id: String(it.id || ""), amount: Math.max(0, Number(it.amount) || 0) }))
          .slice(0, 100)
      : null;

    if (!code?.trim()) {
      return Response.json({ valid: false, message: "Enter a promo code" }, { status: 400 });
    }

    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ valid: false, message: "Invalid store" }, { status: 404 });

    const normalized = code.trim().toUpperCase();
    const snap = await adminDb
      .collection("tenants").doc(tenant.id)
      .collection("promoCodes")
      .where("code", "==", normalized)
      .limit(1)
      .get();

    if (snap.empty) {
      return Response.json({ valid: false, message: "Invalid promo code" });
    }

    const promo = snap.docs[0].data();

    if (!promo.active) {
      return Response.json({ valid: false, message: "This code is no longer active" });
    }

    // Check expiry — treat unparseable dates as expired to be safe
    if (promo.expiresAt) {
      const expiry = safeDate(promo.expiresAt);
      if (!expiry || expiry < new Date()) {
        return Response.json({ valid: false, message: "This code has expired" });
      }
    }

    // Check usage limit
    if (promo.usageLimit > 0 && promo.usageCount >= promo.usageLimit) {
      return Response.json({ valid: false, message: "This code has reached its usage limit" });
    }

    // Check minimum order
    if (promo.minOrder > 0 && Number(subtotal) < promo.minOrder) {
      return Response.json({ valid: false, message: `Minimum order of $${promo.minOrder} required` });
    }

    // Client-history restrictions. Before the client has typed an email the
    // check is deferred; it is enforced again when the booking is created.
    if (promo.firstTimeOnly || promo.returningOnly) {
      const prior = await loadPriorBookings(adminDb.collection("tenants").doc(tenant.id), clientEmail);
      const elig = clientEligibility(promo, prior);
      if (!elig.ok) return Response.json({ valid: false, message: elig.error });
    }

    // Calculate discount. For a product-scoped code the discount applies only
    // to the matching product's price; if that product isn't in the cart the
    // code is rejected (when we were given the cart items to check against).
    const sub = Number(subtotal) || 0;
    const scope = promoDiscountBase(promo, sub, cartItems);
    if (!scope.ok) {
      return Response.json({ valid: false, message: scope.error });
    }
    const base = scope.base;
    let discount = 0;
    if (promo.type === "flat") {
      discount = Math.min(promo.value, base); // can't discount more than the base
    } else {
      discount = Math.min(base, Math.round((base * promo.value) / 100 * 100) / 100);
    }
    const finalTotal = Math.max(0, sub - discount);

    const scopedSuffix = isProductScoped(promo) && promo.productName ? ` on ${promo.productName}` : "";
    const discountMsg = promo.type === "flat"
      ? `$${promo.value} off${scopedSuffix} applied`
      : `${promo.value}% off${scopedSuffix} applied`;

    return Response.json({
      valid: true,
      promoId:      snap.docs[0].id,
      code:         normalized,
      type:         promo.type,
      value:        promo.value,
      discount,
      finalTotal,
      firstTimeOnly: !!promo.firstTimeOnly,
      returningOnly: !!promo.returningOnly,
      productType:   promo.productType || null,
      productId:     promo.productId   || null,
      productName:   promo.productName  || "",
      message:      promo.firstTimeOnly
        ? `${discountMsg} — first-time clients only`
        : promo.returningOnly
          ? `${discountMsg} — existing clients only, verified at checkout`
          : discountMsg,
    });
  } catch (err) {
    console.error("Promo validate error:", err);
    return Response.json({ valid: false, message: "Error validating code" }, { status: 500 });
  }
}
