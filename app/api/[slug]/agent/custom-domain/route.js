import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";
import { stripe, buildConnectedSessionPaymentData } from "@/lib/stripe";
import { requireTenantPaymentAccount, PaymentSetupError } from "@/lib/connect";
import { getAppUrl } from "@/lib/appUrl";

// Self-serve custom-domain connection for a property website, driven from the
// AGENT portal. The agent supplies a domain THEY ALREADY OWN; the studio's
// one-time connection/setup fee (tenant.customDomainCharge) is collected via
// Stripe on the studio's connected account; the request is saved to the
// booking's propertyWebsite.customDomain as PENDING until the studio finishes
// the DNS/hosting connection and marks it verified.
//
// IMPORTANT (legal): the fee is a *setup/connection service fee* for adding an
// already-owned domain to the property website. It is NOT a charge to purchase
// or register a domain. Copy in the UI and the Stripe line item must reflect
// that. We never buy, sell, or register domains here.

const domainRegex = /^[a-zA-Z0-9][a-zA-Z0-9\-\.]{1,61}[a-zA-Z0-9]\.[a-zA-Z]{2,}$/;

function cleanDomain(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\/$/, "");
}

// Resolve + authorize: returns { tenant, agent, bookingRef, bookingData } or a Response error.
async function resolve(params, body) {
  const { token, bookingId } = body;
  if (!token || !bookingId) {
    return { error: Response.json({ error: "token and bookingId are required." }, { status: 400 }) };
  }
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) return { error: Response.json({ error: "Not found." }, { status: 404 }) };

  const agentsSnap = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("agents")
    .where("accessToken", "==", token)
    .limit(1)
    .get();
  if (agentsSnap.empty) return { error: Response.json({ error: "Unauthorized." }, { status: 401 }) };
  const agent = agentsSnap.docs[0].data();

  const bookingRef = adminDb
    .collection("tenants").doc(tenant.id)
    .collection("bookings").doc(bookingId);
  const bookingDoc = await bookingRef.get();
  if (!bookingDoc.exists) return { error: Response.json({ error: "Listing not found." }, { status: 404 }) };
  const bookingData = bookingDoc.data();
  if (!bookingBelongsToAgent(bookingData, agent.email)) {
    return { error: Response.json({ error: "Unauthorized." }, { status: 403 }) };
  }
  if (!bookingData.propertyWebsite) {
    return { error: Response.json({ error: "Property website isn't set up for this listing yet." }, { status: 400 }) };
  }
  return { tenant, agent, bookingRef, bookingData };
}

function feeFor(tenant) {
  const c = tenant.customDomainCharge;
  const enabled = !!c?.enabled;
  const amount = Math.max(0, Math.round(Number(c?.amount) || 0));
  return { enabled: enabled && amount > 0, amount: enabled ? amount : 0 };
}

// GET — current custom-domain status for this listing + the studio's fee.
export async function GET(req, { params }) {
  const url = new URL(req.url);
  const body = { token: url.searchParams.get("token"), bookingId: url.searchParams.get("bookingId") };
  const r = await resolve(params, body);
  if (r.error) return r.error;
  return Response.json({
    customDomain: r.bookingData.propertyWebsite?.customDomain || null,
    fee: feeFor(r.tenant),
  });
}

// POST — request to connect a domain. Saves a PENDING record. If the studio
// charges a fee, returns a Stripe Checkout url; otherwise saves immediately.
export async function POST(req, { params }) {
  try {
    const body = await req.json();
    const r = await resolve(params, body);
    if (r.error) return r.error;
    const { tenant, bookingRef, bookingData } = r;

    const domain = cleanDomain(body.domain);
    if (!domainRegex.test(domain)) {
      return Response.json(
        { error: "Enter a valid domain you already own, e.g. listings.yourbrokerage.com" },
        { status: 400 }
      );
    }

    // Already connected/pending on this listing?
    const existingOnBooking = bookingData.propertyWebsite?.customDomain;
    if (existingOnBooking?.domain === domain && existingOnBooking?.status === "pending_setup") {
      return Response.json({ error: "This domain is already submitted and awaiting setup." }, { status: 409 });
    }

    // Best-effort uniqueness: don't let the same domain be claimed by a tenant
    // or another listing. A missing composite index must not block the request —
    // the studio verifies ownership before the domain goes live either way.
    try {
      const tenantClash = await adminDb
        .collection("tenants").where("customDomain.domain", "==", domain).limit(1).get();
      if (!tenantClash.empty) {
        return Response.json({ error: "This domain is already in use." }, { status: 409 });
      }
    } catch { /* index missing — skip, studio verifies */ }

    const fee = feeFor(tenant);
    const requestedAt = new Date().toISOString();

    // No fee configured → connect request is free; save as pending setup.
    if (!fee.enabled) {
      const customDomain = { domain, verified: false, paid: true, feeCents: 0, status: "pending_setup", requestedAt };
      await bookingRef.update({ "propertyWebsite.customDomain": customDomain, updatedAt: new Date() });
      return Response.json({ ok: true, free: true, customDomain });
    }

    // Fee configured → payment goes to the studio's connected account.
    let connectedAccountId;
    try {
      connectedAccountId = await requireTenantPaymentAccount(tenant);
    } catch (e) {
      if (e instanceof PaymentSetupError) {
        return Response.json(
          { error: "Your photographer hasn't finished setting up payments yet, so the domain fee can't be collected. Please contact them to connect your domain." },
          { status: 403 }
        );
      }
      throw e;
    }

    const amountCents = fee.amount * 100;
    const feeCents = amountCents;

    // Save the request as pending PAYMENT first (webhook flips it to pending_setup on success).
    const pending = { domain, verified: false, paid: false, feeCents, status: "pending_payment", requestedAt };
    await bookingRef.update({ "propertyWebsite.customDomain": pending, updatedAt: new Date() });

    const appUrl = getAppUrl();
    const { getEffectivePlan } = await import("@/lib/plans");
    const metadata = { type: "customDomain", tenantId: tenant.id, bookingId: bookingRef.id, domain };
    const { paymentIntentData } = await buildConnectedSessionPaymentData({
      amountCents,
      connectedAccountId,
      planId: getEffectivePlan(tenant),
      metadata,
    });

    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [{
          price_data: {
            currency: "usd",
            product_data: {
              name: `Custom domain setup — ${domain}`,
              description: "One-time fee to connect and configure a domain you already own to this property website. Does not include purchasing or registering a domain.",
            },
            unit_amount: amountCents,
          },
          quantity: 1,
        }],
        customer_email: r.agent.email || undefined,
        success_url: `${appUrl}/${params.slug}/agent/${bookingRef.id}?token=${body.token}&tab=marketing&domain=success`,
        cancel_url: `${appUrl}/${params.slug}/agent/${bookingRef.id}?token=${body.token}&tab=marketing&domain=cancelled`,
        metadata,
        payment_intent_data: paymentIntentData,
      },
      { idempotencyKey: `custdomain_${bookingRef.id}_${domain}_${amountCents}` }
    );

    return Response.json({ url: session.url });
  } catch (err) {
    console.error("[agent/custom-domain] error:", err);
    return Response.json({ error: "Couldn't start the domain connection. Please try again." }, { status: 500 });
  }
}

// DELETE — cancel a domain request that hasn't been connected yet.
export async function DELETE(req, { params }) {
  try {
    const body = await req.json().catch(() => ({}));
    const r = await resolve(params, body);
    if (r.error) return r.error;
    const current = r.bookingData.propertyWebsite?.customDomain;
    if (current?.verified) {
      return Response.json(
        { error: "This domain is already live. Contact your photographer to change or remove it." },
        { status: 409 }
      );
    }
    await r.bookingRef.update({ "propertyWebsite.customDomain": null, updatedAt: new Date() });
    return Response.json({ ok: true });
  } catch (err) {
    console.error("[agent/custom-domain] delete error:", err);
    return Response.json({ error: "Couldn't remove the domain." }, { status: 500 });
  }
}
