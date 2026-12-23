import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { stripe } from "@/lib/stripe";
import { getAppUrl } from "@/lib/appUrl";
import { safeDate } from "@/lib/dateUtils";
import { sendDepositRequestEmail } from "@/lib/email";
import { sanitizeAdditionalClients } from "@/lib/bookingContacts";
import { resolveBookingPaymentContext, isLegacyGrandfatheredTenant } from "@/lib/paymentArchitecture";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId };
  } catch { return null; }
}

// POST /api/dashboard/bookings/[id]/send-deposit
// Creates a Stripe Checkout Session for the deposit and returns the URL.
// Admin can then send this URL to the client.
export async function POST(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const bookingDoc = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id)
    .get();

  if (!bookingDoc.exists) return Response.json({ error: "Booking not found" }, { status: 404 });

  const booking = bookingDoc.data();

  if (booking.depositPaid) {
    return Response.json({ error: "Deposit already collected" }, { status: 400 });
  }

  // Who gets the deposit request. By default: EVERY agent on the booking (the
  // primary client + any additional agents). The caller may pass `agentEmail`
  // to send to one specific agent instead. The link/Stripe session is the same
  // single session for everyone — whoever pays first settles it.
  let body = {};
  try { body = (await req.json()) || {}; } catch { /* no body = send to all */ }
  const requestedEmail = String(body.agentEmail || "").toLowerCase().trim() || null;

  const allAgents = [
    { name: booking.clientName || "", email: String(booking.clientEmail || "").toLowerCase().trim() },
    ...sanitizeAdditionalClients(booking.additionalClients),
  ].filter((a) => a.email);
  const seenAgent = new Set();
  const dedupedAgents = allAgents.filter((a) => (seenAgent.has(a.email) ? false : seenAgent.add(a.email)));
  const recipients = requestedEmail
    ? dedupedAgents.filter((a) => a.email === requestedEmail)
    : dedupedAgents;

  if (requestedEmail && recipients.length === 0) {
    return Response.json({ error: "That agent isn't on this booking." }, { status: 400 });
  }
  if (recipients.length === 0) {
    return Response.json({ error: "This booking has no agent email to send the deposit request to." }, { status: 400 });
  }
  const recipientEmails = recipients.map((r) => r.email);

  const tenant = await getTenantById(ctx.tenantId);
  if (!tenant) return Response.json({ error: "Tenant not found" }, { status: 404 });

  // If the studio has a service agreement enabled and this booking hasn't accepted
  // it yet, the client must accept it before paying. Rather than hand them the raw
  // Stripe checkout (which has no contract), we route the link through an in-app
  // pay page (/{slug}/pay/{id}) that shows a subtle "I agree" checkbox and only
  // then forwards to Stripe. Once accepted (contractSigned), we go straight to Stripe.
  const needsAgreement = !!tenant.bookingConfig?.serviceAgreement?.enabled && !booking.contractSigned;
  let agreementToken = booking.agreementToken || null;
  const buildClientUrl = (stripeUrl) => {
    if (!needsAgreement) return stripeUrl;
    return `${getAppUrl()}/${tenant.slug || ""}/pay/${params.id}?t=${agreementToken}`;
  };

  // If a checkout session was recently generated (within 4 hours) reuse it rather
  // than creating a new Stripe session every time the button is clicked — BUT we
  // must still email the client. Clicking "send" is an explicit request to notify
  // the client, so reusing the Stripe session must never suppress the email
  // (previously the cached branch returned early and no email was ever sent).
  const lastSent = safeDate(booking.emailCooldowns?.deposit);
  const canReuseSession =
    !!lastSent &&
    Date.now() - lastSent.getTime() < 4 * 60 * 60 * 1000 &&
    !!booking.depositCheckoutUrl &&
    // When an agreement is required, an existing token must already be present for
    // the gated link to work; if it somehow isn't, regenerate instead.
    (!needsAgreement || !!agreementToken);

  if (canReuseSession) {
    const cachedClientUrl = buildClientUrl(booking.depositCheckoutUrl);
    let cachedSentCount = 0;
    try {
      cachedSentCount = await sendDepositRequestEmail({ booking, depositUrl: cachedClientUrl, tenant, recipients });
    } catch (e) {
      console.error("[send-deposit] email failed (non-fatal, cached session):", e?.message);
    }
    const cachedEmailSent = cachedSentCount > 0;
    const { logBookingActivity } = await import("@/lib/activityLog");
    await logBookingActivity(ctx.tenantId, params.id, {
      type:      "deposit_link",
      title:     cachedEmailSent ? `Deposit request emailed (${cachedSentCount})` : "Deposit link generated",
      channel:   cachedEmailSent ? "email" : null,
      recipient: cachedEmailSent ? recipientEmails.join(", ") : null,
      link:      cachedClientUrl,
      message:   `Deposit request for ${booking.fullAddress || booking.address || "property"}.\nSent to: ${recipientEmails.join(", ")}\nPay deposit: ${cachedClientUrl}`,
    }).catch(() => {});
    return Response.json({ url: cachedClientUrl, cached: true, emailSent: cachedEmailSent, sentCount: cachedSentCount, recipients: recipientEmails });
  }

  // Use the booking's stored deposit amount. A stored 0 means "no deposit" — do
  // NOT fabricate a 50% deposit (?? not ||), so no-deposit bookings stay at $0.
  const depositAmount = booking.depositAmount ?? Math.round((booking.totalPrice || 0) * 0.5);
  if (!depositAmount || depositAmount <= 0) {
    return Response.json({ error: "This booking has no deposit configured (pay-in-full). Use the full payment link instead." }, { status: 400 });
  }
  if (Math.round(depositAmount * 100) < 50) {
    return Response.json({ error: `Deposit of $${depositAmount} is below the $0.50 minimum for online payment.` }, { status: 400 });
  }

  const appUrl = getAppUrl();
  const address = booking.fullAddress || booking.address || "Property";

  // Build Checkout Session — use tenant's Connect account if available
  const sessionParams = {
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [{
      price_data: {
        currency: "usd",
        product_data: {
          name: `Deposit — ${address}`,
          description: `${tenant.businessName || "Photography"} booking deposit`,
        },
        unit_amount: Math.round(depositAmount * 100),
      },
      quantity: 1,
    }],
    customer_email: booking.clientEmail || undefined,
    success_url: `${appUrl}/payment-success?bookingId=${params.id}&type=deposit&slug=${encodeURIComponent(tenant.slug || "")}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:  `${appUrl}/${tenant.slug || ""}/book/payment?cancelled=true`,
    metadata: {
      bookingId:  params.id,
      tenantId:   ctx.tenantId,
      type:       "deposit",
      clientName: booking.clientName || "",
    },
    payment_intent_data: {
      metadata: {
        bookingId: params.id,
        tenantId:  ctx.tenantId,
        type:      "deposit",
      },
    },
  };

  // This booking's payment architecture is fixed at creation (§5): a deposit
  // link must route exactly like the booking's original charge, even if the
  // tenant has since migrated. Resolve from the BOOKING, not the tenant.
  const bookingCtx = resolveBookingPaymentContext(booking, tenant);

  // Fail closed: a LEGACY deposit link may only route to a platform-funded
  // destination charge for a grandfathered/fee-exempt tenant.
  if (bookingCtx.architecture === "legacy" && !isLegacyGrandfatheredTenant(tenant)) {
    console.error(`[send-deposit] routing blocked — tenant=${ctx.tenantId} non-grandfathered legacy deposit`);
    const { tenantPaymentBlockedResponse } = await import("@/lib/connect");
    return tenantPaymentBlockedResponse();
  }

  // Fail closed: a payable deposit link requires a verified payment account.
  // Legacy → the tenant's Connect account (charge settles on the platform).
  // Direct → the connected account the booking was created on (merchant of record).
  let connectedAccountId;
  try {
    const { requireTenantPaymentAccount, requireTenantDirectAccount } = await import("@/lib/connect");
    if (bookingCtx.architecture === "direct") {
      connectedAccountId = bookingCtx.connectedAccountId;
      await requireTenantDirectAccount({
        paymentMigration: { state: "direct_enabled", directAccountId: connectedAccountId, directAccountVerified: true },
      });
    } else {
      connectedAccountId = await requireTenantPaymentAccount(tenant);
    }
  } catch (e) {
    console.error(`[send-deposit] payment blocked — tenant=${ctx.tenantId} reason=${e?.reason || e?.message}`);
    const { tenantPaymentBlockedResponse } = await import("@/lib/connect");
    return tenantPaymentBlockedResponse();
  }

  let session;
  try {
    const { getEffectivePlan } = await import("@/lib/plans");
    const { buildTenantSessionPaymentData } = await import("@/lib/stripe");
    const { paymentIntentData, requestOptions } = await buildTenantSessionPaymentData({
      architecture: bookingCtx.architecture,
      amountCents: Math.round(depositAmount * 100),
      connectedAccountId,
      planId: getEffectivePlan(tenant),
      metadata: sessionParams.payment_intent_data.metadata,
    });
    session = await stripe.checkout.sessions.create(
      { ...sessionParams, payment_intent_data: paymentIntentData },
      { idempotencyKey: `dep_${params.id}_${Math.round(depositAmount * 100)}`, ...(requestOptions || {}) }
    );
  } catch (e) {
    console.error("[send-deposit] Stripe checkout failed:", e?.message);
    return Response.json({ error: "Failed to create payment link." }, { status: 500 });
  }

  // Mint a stable agreement token if the client will be routed through the
  // in-app pay page to accept the service agreement before Stripe.
  if (needsAgreement && !agreementToken) {
    agreementToken = (await import("uuid")).v4().replace(/-/g, "");
  }

  // Store the checkout session ID and cooldown timestamp
  await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id)
    .update({
      depositCheckoutSessionId: session.id,
      depositCheckoutUrl: session.url,
      ...(needsAgreement && agreementToken ? { agreementToken } : {}),
      "emailCooldowns.deposit": new Date(),
    });

  // The client-facing link: the agreement-gated pay page when an agreement is
  // required, otherwise the raw Stripe checkout.
  const clientUrl = buildClientUrl(session.url);

  // Send the deposit request to every recipient (non-fatal — URL is still
  // returned even if email fails), each personalized to that agent.
  let sentCount = 0;
  try {
    sentCount = await sendDepositRequestEmail({ booking, depositUrl: clientUrl, tenant, recipients });
  } catch (e) {
    console.error("[send-deposit] email failed (non-fatal):", e?.message);
  }
  const emailSent = sentCount > 0;

  const { logBookingActivity } = await import("@/lib/activityLog");
  await logBookingActivity(ctx.tenantId, params.id, {
    type:      "deposit_link",
    title:     emailSent ? `Deposit request emailed (${sentCount})` : "Deposit link generated",
    channel:   emailSent ? "email" : null,
    recipient: emailSent ? recipientEmails.join(", ") : null,
    link:      clientUrl,
    message:   `Deposit request for ${booking.fullAddress || booking.address || "property"}.\nSent to: ${recipientEmails.join(", ")}\nPay deposit: ${clientUrl}`,
  });

  return Response.json({ url: clientUrl, sessionId: session.id, emailSent, sentCount, recipients: recipientEmails });
}
