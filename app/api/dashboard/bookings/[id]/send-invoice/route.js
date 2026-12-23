import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { sendInvoiceEmail } from "@/lib/email";
import { stripe } from "@/lib/stripe";
import { getAppUrl } from "@/lib/appUrl";
import { safeDate } from "@/lib/dateUtils";
import { logBookingActivity } from "@/lib/activityLog";
import { resolveBookingPaymentContext, isLegacyGrandfatheredTenant } from "@/lib/paymentArchitecture";
import { loadCollectedCents, reconcileOutstanding } from "@/lib/collectedFromLedger";

const EMAIL_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 hours between invoice sends

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId };
  } catch { return null; }
}

// POST /api/dashboard/bookings/[id]/send-invoice
// Sends an invoice email to the client with an optional Stripe Checkout payment link.
export async function POST(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const bookingDoc = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id)
    .get();

  if (!bookingDoc.exists) return Response.json({ error: "Booking not found" }, { status: 404 });

  const booking = bookingDoc.data();

  // Cooldown: prevent spamming invoice emails to the same client
  const lastSent = safeDate(booking.emailCooldowns?.invoice);
  if (lastSent && Date.now() - lastSent.getTime() < EMAIL_COOLDOWN_MS) {
    return Response.json({ error: "Invoice was recently sent. Please wait before resending." }, { status: 429 });
  }

  const tenant  = await getTenantById(ctx.tenantId);
  if (!tenant) return Response.json({ error: "Tenant not found" }, { status: 404 });

  // Body is optional (older callers send no body)
  const body    = await req.json().catch(() => ({}));
  const payFull = body?.payFull === true;

  const appUrl = getAppUrl();
  const address = booking.fullAddress || booking.address || "Property";

  // Determine amount due and build a Stripe Checkout link
  const paidInFull  = booking.paidInFull || booking.balancePaid;
  const depositPaid = booking.depositPaid;

  const promoDiscount = Number(booking.promoDiscount) || 0;

  // Reconcile the true outstanding balance against the payment activity ledger
  // (what Stripe ACTUALLY captured) rather than trusting the stored
  // remainingBalance, which can under-state the balance when a prior payment
  // captured less than the booking owed (stale deposit link after a total edit).
  // This guarantees a "balance due" / "full invoice" link never asks for too
  // little. The amount is clamped to a non-negative dollar figure below.
  const bookingRef = adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id);
  const ledger = await loadCollectedCents(bookingRef);
  const recon = reconcileOutstanding({
    totalCents: Math.round((Number(booking.totalPrice) || 0) * 100),
    promoCents: Math.round(promoDiscount * 100),
    storedRemainingCents: Math.round((Number(booking.remainingBalance) || 0) * 100),
    offlineCollectedCents: Math.round((Number(booking.offlinePaymentAmount) || 0) * 100),
    ledgerCollectedCents: ledger.hasLedger ? ledger.collectedCents : null,
  });
  const reconciledBalanceDue = recon.outstandingCents / 100;

  let amountDue, paymentLabel, paymentType;
  if (paidInFull) {
    amountDue    = 0;
    paymentLabel = "Paid";
    paymentType  = "balance";
  } else if (payFull && !depositPaid) {
    // Tenant chose "pay full invoice" — charge total minus anything already
    // collected (normally $0, but never re-charge a captured partial).
    const netTotal = Math.max(0, (booking.totalPrice || 0) - promoDiscount);
    amountDue    = ledger.hasLedger ? Math.max(0, netTotal - ledger.collectedCents / 100) : netTotal;
    paymentLabel = "Full invoice";
    paymentType  = "full";
  } else if (depositPaid) {
    amountDue    = reconciledBalanceDue;
    paymentLabel = "Balance due";
    paymentType  = "balance";
  } else {
    amountDue    = Math.max(0, (booking.depositAmount || booking.totalPrice || 0) - promoDiscount);
    paymentLabel = "Deposit";
    paymentType  = "deposit";
  }

  let paymentUrl = null;

  // An invoice for an existing booking must route exactly like that booking's
  // original charge (§5) — resolve architecture from the BOOKING, not the tenant.
  const bookingCtx = resolveBookingPaymentContext(booking, tenant);

  if (amountDue >= 0.5) {
    // Fail closed: a LEGACY invoice link may only route to a platform-funded
    // destination charge for a grandfathered/fee-exempt tenant.
    if (bookingCtx.architecture === "legacy" && !isLegacyGrandfatheredTenant(tenant)) {
      console.error(`[send-invoice] routing blocked — tenant=${ctx.tenantId} non-grandfathered legacy invoice`);
      const { tenantPaymentBlockedResponse } = await import("@/lib/connect");
      return tenantPaymentBlockedResponse();
    }
    // Fail closed: a payable invoice link requires a verified payment account.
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
      console.error(`[send-invoice] payment blocked — tenant=${ctx.tenantId} reason=${e?.reason || e?.message}`);
      const { tenantPaymentBlockedResponse } = await import("@/lib/connect");
      return tenantPaymentBlockedResponse();
    }
    try {
      const sessionParams = {
        mode: "payment",
        payment_method_types: ["card"],
        line_items: [{
          price_data: {
            currency: "usd",
            product_data: {
              name: `${paymentLabel} — ${address}`,
              description: `${tenant.businessName || "Photography"} invoice`,
            },
            unit_amount: Math.round(amountDue * 100),
          },
          quantity: 1,
        }],
        customer_email: booking.clientEmail || undefined,
        success_url: `${appUrl}/payment-success?bookingId=${params.id}&type=${paymentType}&slug=${encodeURIComponent(tenant.slug || "")}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:  `${appUrl}/${tenant.slug || ""}/book/payment?cancelled=true`,
        metadata: {
          bookingId:  params.id,
          tenantId:   ctx.tenantId,
          type:       paymentType,
          clientName: booking.clientName || "",
        },
        payment_intent_data: {
          metadata: {
            bookingId: params.id,
            tenantId:  ctx.tenantId,
            type:      paymentType,
          },
        },
      };

      const { getEffectivePlan } = await import("@/lib/plans");
      const { buildTenantSessionPaymentData } = await import("@/lib/stripe");
      const { paymentIntentData, requestOptions } = await buildTenantSessionPaymentData({
        architecture: bookingCtx.architecture,
        amountCents: Math.round(amountDue * 100),
        connectedAccountId,
        planId: getEffectivePlan(tenant),
        metadata: sessionParams.payment_intent_data.metadata,
      });
      const session = await stripe.checkout.sessions.create(
        { ...sessionParams, payment_intent_data: paymentIntentData },
        { idempotencyKey: `inv_${params.id}_${paymentType}_${Math.round(amountDue * 100)}`, ...(requestOptions || {}) }
      );

      paymentUrl = session.url;
    } catch (e) {
      console.error("[send-invoice] Stripe checkout failed (non-fatal):", e?.message);
    }
  }

  await sendInvoiceEmail({ booking, paymentUrl, tenant });

  await logBookingActivity(ctx.tenantId, params.id, {
    type:      "invoice_sent",
    title:     `Invoice emailed${amountDue >= 0.5 ? ` — ${paymentLabel} $${amountDue.toLocaleString()}` : ""}`,
    channel:   "email",
    recipient: booking.clientEmail || null,
    link:      paymentUrl || null,
    message:   `Invoice for ${address}.\n${paymentLabel}: $${amountDue.toLocaleString()}.${paymentUrl ? `\nPayment link: ${paymentUrl}` : ""}`,
  });

  // Stamp cooldown timestamp so rapid re-sends are blocked
  await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id)
    .update({ "emailCooldowns.invoice": new Date() });

  return Response.json({ ok: true, paymentUrl });
}
