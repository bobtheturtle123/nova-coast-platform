import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { stripe } from "@/lib/stripe";
import { getAppUrl } from "@/lib/appUrl";
import {
  isConfigured,
  searchDomain,
  buildContact,
  validateContact,
  isValidDomainName,
  retailDomainPricing,
} from "@/lib/vercelDomains";

// Is this domain already connected to anyone? Checks the multi-domain
// `customDomains` collection AND the legacy single `tenant.customDomain` field.
async function domainOwner(domain) {
  const map = await adminDb.collection("customDomains").doc(domain).get();
  if (map.exists) return map.data().tenantId || "unknown";
  const legacy = await adminDb
    .collection("tenants")
    .where("customDomain.domain", "==", domain)
    .limit(1)
    .get();
  return legacy.empty ? null : legacy.docs[0].id;
}

// Tenant-side "buy a domain for this property website" (Aryeo model).
//   GET  ?check=<domain>  → live availability + price (works without a token)
//   GET                   → current domain status + prefill + whether buying is enabled
//   POST { domain, contact, years } → validate + start an at-cost Stripe Checkout
//
// The actual registration happens in the Stripe webhook (type "domainPurchase")
// AFTER payment succeeds, so no domain is ever bought without being paid for.

async function getCtx(req) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.tenantId) return null;
    // Only owners/admins can spend money.
    if (decoded.role && decoded.role !== "admin" && decoded.role !== "owner") {
      return { forbidden: true };
    }
    return { tenantId: decoded.tenantId, uid: decoded.uid };
  } catch {
    return null;
  }
}

function cleanDomain(raw) {
  return String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}

export async function GET(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.forbidden)
    return Response.json({ error: "Forbidden" }, { status: 403 });

  const configured = isConfigured();
  const url = new URL(req.url);
  const check = url.searchParams.get("check");

  // --- availability + price check -----------------------------------------
  if (check) {
    const domain = cleanDomain(check);
    if (!isValidDomainName(domain)) {
      return Response.json(
        { error: "Enter a full domain, e.g. yourbrand.com" },
        { status: 400 }
      );
    }
    // Global uniqueness: already connected to anyone?
    const owner = await domainOwner(domain);
    if (owner && owner !== ctx.tenantId) {
      return Response.json({
        domain,
        available: false,
        reason: "in_use",
        configured,
      });
    }
    try {
      const r = await searchDomain(domain);
      const pricing = r?.available ? retailDomainPricing(r.price) : null;
      return Response.json({
        domain,
        available: !!r?.available,
        price: pricing ? pricing.total : null, // what the tenant pays (incl. $10 margin + Stripe)
        domainCost: r?.price ?? null, // raw Vercel cost (reference)
        renewalPrice: r?.renewalPrice ?? null,
        premium: !!r?.premium,
        years: r?.years ?? 1,
        currency: "USD",
        configured,
      });
    } catch (err) {
      console.error("[domain] search failed:", err?.message);
      return Response.json(
        { error: "Could not check that domain right now. Try again." },
        { status: 502 }
      );
    }
  }

  // --- current status + prefill -------------------------------------------
  const tDoc = await adminDb.collection("tenants").doc(ctx.tenantId).get();
  const tenant = tDoc.data() || {};

  // This listing's domain (multi-domain collection), with legacy fallback.
  let forThisListing = null;
  const mapSnap = await adminDb
    .collection("customDomains")
    .where("tenantId", "==", ctx.tenantId)
    .where("listingId", "==", params.id)
    .limit(1)
    .get();
  if (!mapSnap.empty) {
    forThisListing = mapSnap.docs[0].data();
  } else if (tenant.customDomain && tenant.customDomain.listingId === params.id) {
    forThisListing = tenant.customDomain; // legacy
  }
  const cd = forThisListing;

  const ownerName = (tenant.ownerName || "").trim();
  const [firstName, ...rest] = ownerName.split(/\s+/);
  const prefill = {
    firstName: firstName || "",
    lastName: rest.join(" ") || "",
    email: tenant.email || "",
    phone: tenant.phone || "",
    companyName: tenant.businessName || "",
    zip: tenant.fromZip || "",
    country: "US",
  };

  return Response.json({
    configured,
    customDomain: cd, // tenant-level current domain (any listing)
    forThisListing, // same, only if it belongs to this listing
    prefill,
  });
}

export async function POST(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.forbidden)
    return Response.json({ error: "Forbidden" }, { status: 403 });

  if (!isConfigured()) {
    return Response.json(
      {
        error:
          "Domain purchasing isn't enabled yet. Your platform admin needs to finish setup.",
        code: "not_enabled",
      },
      { status: 400 }
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  const domain = cleanDomain(body.domain);
  const years = Number(body.years) > 0 ? Math.floor(Number(body.years)) : 1;

  if (!isValidDomainName(domain)) {
    return Response.json({ error: "Invalid domain." }, { status: 400 });
  }

  // Verify the listing belongs to this tenant.
  const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);
  const listingDoc = await tenantRef
    .collection("bookings")
    .doc(params.id)
    .get();
  if (!listingDoc.exists) {
    return Response.json({ error: "Listing not found." }, { status: 404 });
  }

  // Global uniqueness guard.
  const owner = await domainOwner(domain);
  if (owner && owner !== ctx.tenantId) {
    return Response.json(
      { error: "This domain is already in use." },
      { status: 409 }
    );
  }

  // Build + validate the registrant contact.
  const contact = buildContact(body.contact || {});
  const contactErrors = validateContact(contact);
  if (contactErrors.length) {
    return Response.json(
      {
        error: "Please complete the registrant contact details.",
        fields: contactErrors,
      },
      { status: 400 }
    );
  }

  // Confirm it's still available + get the live price (guards against a stale
  // price in the browser and against someone registering it meanwhile).
  let search;
  try {
    search = await searchDomain(domain);
  } catch (err) {
    console.error("[domain] pre-buy search failed:", err?.message);
    return Response.json(
      { error: "Could not verify that domain right now. Try again." },
      { status: 502 }
    );
  }
  if (!search?.available) {
    return Response.json(
      { error: "That domain is no longer available." },
      { status: 409 }
    );
  }
  const domainCost = Number(search.price);
  const pricing = retailDomainPricing(domainCost);
  if (!pricing) {
    return Response.json(
      { error: "Pricing for that domain is unavailable." },
      { status: 409 }
    );
  }

  const tenant = (await tenantRef.get()).data() || {};

  // Ensure a Stripe customer on the PLATFORM account (money must fund the
  // platform, which pays Vercel — never a connected account).
  let customerId = tenant.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: tenant.email || contact.email,
      name: tenant.businessName || undefined,
      metadata: { tenantId: ctx.tenantId },
    });
    customerId = customer.id;
    await tenantRef.update({ stripeCustomerId: customerId });
  }

  const appUrl = getAppUrl();
  const unitAmount = Math.round(pricing.total * 100);

  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: unitAmount,
            product_data: {
              name: `Custom domain — ${domain}`,
              description: `${years}-year registration + setup, auto-connected to your property website (no DNS setup). Non-refundable. Renews by contacting your studio.`,
            },
          },
        },
      ],
      metadata: {
        type: "domainPurchase",
        tenantId: ctx.tenantId,
        listingId: params.id,
        domain,
      },
      success_url: `${appUrl}/dashboard/listings/${params.id}?tab=website&domain=success`,
      cancel_url: `${appUrl}/dashboard/listings/${params.id}?tab=website&domain=cancelled`,
    });
  } catch (err) {
    console.error("[domain] checkout create failed:", err?.message);
    return Response.json(
      { error: "Could not start checkout. Try again." },
      { status: 500 }
    );
  }

  // Record a pending order the webhook will complete (keyed by session id).
  // domainCostUsd = what we pay Vercel (used as the buy expectedPrice);
  // retailUsd     = what the tenant was charged (domain + $10 margin + Stripe).
  await tenantRef.collection("domainOrders").doc(session.id).set({
    domain,
    years,
    domainCostUsd: pricing.domainCost,
    retailUsd: pricing.total,
    marginUsd: pricing.margin,
    listingId: params.id,
    contact,
    status: "pending_payment",
    stripeSessionId: session.id,
    createdAt: new Date().toISOString(),
  });

  return Response.json({ url: session.url });
}
