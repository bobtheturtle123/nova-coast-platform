import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { createTenantPaymentIntent, stripe, paymentDescription } from "@/lib/stripe";
import { rateLimit } from "@/lib/rateLimit";
import { getEffectivePlan } from "@/lib/plans";
import { resolveBookingPaymentContext } from "@/lib/paymentArchitecture";
import { loadCollectedCents, reconcileOutstanding } from "@/lib/collectedFromLedger";

export async function POST(req, { params }) {
  try {
    const { limited } = await rateLimit(req, "balance-intent", 10, 3600);
    if (limited) return Response.json({ error: "Too many requests" }, { status: 429 });

    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ error: "Not found" }, { status: 404 });

    let body;
    try { body = await req.json(); } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }

    const { bookingId } = body;
    if (!bookingId || typeof bookingId !== "string" || !/^[\w-]{6,64}$/.test(bookingId)) {
      return Response.json({ error: "Invalid bookingId" }, { status: 400 });
    }

    const bookingRef = adminDb
      .collection("tenants").doc(tenant.id)
      .collection("bookings").doc(bookingId);

    const bookingDoc = await bookingRef.get();
    if (!bookingDoc.exists) return Response.json({ error: "Booking not found" }, { status: 404 });

    const booking = bookingDoc.data();
    if (booking.balancePaid) return Response.json({ error: "Balance already paid" }, { status: 400 });

    // The stored remainingBalance is an EXPECTED figure and can under-state the
    // true balance when a prior payment captured less than the booking owed.
    // Reconcile against the payment activity ledger (what Stripe ACTUALLY
    // captured) so the balance charge = total − actually-collected and never
    // asks for too little.
    const ledger = await loadCollectedCents(bookingRef);
    const recon = reconcileOutstanding({
      totalCents: Math.round((Number(booking.totalPrice) || 0) * 100),
      promoCents: Math.round((Number(booking.promoDiscount) || 0) * 100),
      storedRemainingCents: Math.round((Number(booking.remainingBalance) || 0) * 100),
      offlineCollectedCents: Math.round((Number(booking.offlinePaymentAmount) || 0) * 100),
      ledgerCollectedCents: ledger.hasLedger ? ledger.collectedCents : null,
    });
    const amountCents = recon.outstandingCents;
    if (amountCents < 50) {
      return Response.json({ error: "Balance too low to charge" }, { status: 400 });
    }

    // Resolve from the BOOKING's own persisted architecture — a balance must
    // route exactly like its original deposit, even if the tenant has since
    // migrated to direct charges (spec §5). Historical bookings with no stored
    // architecture resolve to LEGACY (what they truly are).
    const bookingCtx = resolveBookingPaymentContext(booking, tenant);

    // Fail closed: no platform-account fallback for tenant client payments.
    let connectedAccountId;
    try {
      if (bookingCtx.architecture === "direct") {
        const { requireTenantDirectAccount } = await import("@/lib/connect");
        // Validate the exact account the booking was created on (not whatever
        // the tenant's current direct account is) — pin to the booking context.
        connectedAccountId = bookingCtx.connectedAccountId;
        if (!connectedAccountId) throw new Error("Booking has no direct account context");
        await requireTenantDirectAccount({ paymentMigration: { state: "direct_enabled", directAccountId: connectedAccountId, directAccountVerified: true } });
      } else {
        const { requireTenantPaymentAccount } = await import("@/lib/connect");
        connectedAccountId = await requireTenantPaymentAccount(tenant);
      }
    } catch (e) {
      console.error(`[balance-intent] payment blocked — tenant=${tenant.id} arch=${bookingCtx.architecture} reason=${e?.reason || e?.message}`);
      const { customerPaymentBlockedResponse } = await import("@/lib/connect");
      return customerPaymentBlockedResponse();
    }

    const paymentIntent = await createTenantPaymentIntent({
      architecture: bookingCtx.architecture,
      amountCents,
      connectedAccountId,
      metadata: { bookingId, type: "balance", tenantId: tenant.id },
      description: paymentDescription("balance", { businessName: tenant.businessName, address: booking.fullAddress }),
      receiptEmail: booking.clientEmail,
      planId: getEffectivePlan(tenant),
      idempotencyKey: `bal_${bookingId}_${amountCents}`,
    });

    return Response.json({
      clientSecret: paymentIntent.client_secret,
      architecture: bookingCtx.architecture,
      // For DIRECT charges the client must initialize Stripe.js with
      // { stripeAccount } so the PaymentElement confirms on the connected
      // account. Null for legacy (confirmed on the platform account).
      stripeAccount: bookingCtx.architecture === "direct" ? connectedAccountId : null,
    });
  } catch (err) {
    console.error("Balance intent error:", err);
    return Response.json({ error: "Failed to create payment" }, { status: 500 });
  }
}
