import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { stripe, PLAN_PRICE_IDS } from "@/lib/stripe";
import { getAppUrl } from "@/lib/appUrl";
import { actionRequiresAcceptance, recordActionAcceptance, clientIpFrom } from "@/lib/legal/consentBundle";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  const decoded = await adminAuth.verifyIdToken(auth);
  if (!decoded.tenantId) return null;
  if (decoded.role && decoded.role !== "admin" && decoded.role !== "owner") return null; // staff/photographers cannot make purchases
  return { uid: decoded.uid, tenantId: decoded.tenantId };
}

export async function POST(req) {
  try {
    const ctx = await getCtx(req);
    if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const { plan, successPath, promoCode, acceptedBilling = false } = await req.json();
    const priceId  = PLAN_PRICE_IDS[plan];
    if (!priceId) return Response.json({ error: "Invalid plan" }, { status: 400 });

    // Subscription-terms acceptance gate — enforced ONLY once the billing policy
    // is published. Dormant (no-op) while it is a draft, so preview checkout is
    // never blocked. Does not touch payment processing itself.
    if (actionRequiresAcceptance("subscription") && !acceptedBilling) {
      return Response.json(
        { error: "You must accept the Subscription & Refund Policy to continue.", code: "legal-acceptance-required" },
        { status: 400 }
      );
    }

    // If a promo code came through (e.g. DEMO50 from the demo CTA), try to
    // pre-apply it. Falls back to manual entry if the code isn't configured.
    let promoDiscount = null;
    if (promoCode) {
      try {
        const found = await stripe.promotionCodes.list({ code: String(promoCode).trim(), active: true, limit: 1 });
        if (found.data[0]) promoDiscount = found.data[0].id;
      } catch { /* ignore — fall back to allow_promotion_codes */ }
    }

    const tenantDoc = await adminDb.collection("tenants").doc(ctx.tenantId).get();
    const tenant    = tenantDoc.data();

    // Create or retrieve Stripe customer
    let customerId = tenant.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: tenant.email,
        name:  tenant.businessName,
        metadata: { tenantId: ctx.tenantId },
      });
      customerId = customer.id;
      await adminDb.collection("tenants").doc(ctx.tenantId).update({ stripeCustomerId: customerId });
    }

    // Create Stripe Checkout session for subscription
    const session = await stripe.checkout.sessions.create({
      mode:                   "subscription",
      customer:               customerId,
      line_items:             [{ price: priceId, quantity: 1 }],
      // Stripe disallows allow_promotion_codes together with discounts.
      ...(promoDiscount
        ? { discounts: [{ promotion_code: promoDiscount }] }
        : { allow_promotion_codes: true }),
      // Session-level metadata lets checkout.session.completed update the tenant immediately
      metadata: { tenantId: ctx.tenantId, plan },
      success_url:  successPath ? `${getAppUrl()}${successPath}` : `${getAppUrl()}/dashboard/billing?subscribed=true`,
      cancel_url:   successPath ? `${getAppUrl()}${successPath.split("?")[0]}` : `${getAppUrl()}/dashboard/billing`,
      subscription_data: {
        metadata: { tenantId: ctx.tenantId, plan },
      },
    });

    // Record immutable acceptance of the subscription terms, bound to the exact
    // published document hash. Best-effort and non-fatal: a failure here must not
    // prevent the checkout session that was already created from being used.
    if (acceptedBilling) {
      try {
        await recordActionAcceptance({
          tenantId: ctx.tenantId,
          subjectId: ctx.uid,
          action: "subscription",
          ip: clientIpFrom(req),
          userAgent: req.headers.get("user-agent") || null,
          method: "checkbox",
        });
      } catch (err) {
        console.error("Legal acceptance (subscription) record failed:", err?.message);
      }
    }

    return Response.json({ url: session.url });
  } catch (err) {
    console.error("Subscribe error:", err);
    return Response.json({ error: "Failed to start checkout" }, { status: 500 });
  }
}
