import { adminDb } from "@/lib/firebase-admin";
import { createTenantPaymentIntent, paymentDescription } from "@/lib/stripe";
import { rateLimit } from "@/lib/rateLimit";
import { getEffectivePlan } from "@/lib/plans";
import { resolveBookingPaymentContext, isLegacyGrandfatheredTenant } from "@/lib/paymentArchitecture";
import { loadCollectedCents, reconcileOutstanding } from "@/lib/collectedFromLedger";

// Legacy gallery balance payment. The tenant is derived ENTIRELY from the
// gallery's strong access token (galleryTokens/{token} -> tenantId, galleryId),
// never from a browser-supplied tenantId. The gallery is verified to own the
// token and the booking, so a caller cannot mix another tenant's id, point a
// payment at a gallery they don't hold the token for, or apply one gallery's
// payment to another.
export async function POST(req) {
  const rl = await rateLimit(req, "balance-intent", 10, 3600);
  if (rl.limited) return Response.json({ error: "Too many requests" }, { status: 429 });

  try {
    const body = await req.json().catch(() => ({}));
    // Accept the gallery access token (preferred). `bookingId` is accepted for
    // back-compat but is IGNORED for tenant/gallery resolution.
    const token = String(body.token || body.galleryToken || "").trim();
    if (!token || !/^[A-Za-z0-9_-]{20,200}$/.test(token)) {
      return Response.json({ error: "A valid gallery link is required." }, { status: 400 });
    }

    // 1) token -> tenantId + galleryId (trusted server index)
    const tokenDoc = await adminDb.collection("galleryTokens").doc(token).get();
    if (!tokenDoc.exists) return Response.json({ error: "Gallery not found." }, { status: 404 });
    const { tenantId, galleryId } = tokenDoc.data();
    if (!tenantId || !galleryId) return Response.json({ error: "Gallery not found." }, { status: 404 });

    // 2) load the gallery under that tenant and confirm it owns this token
    const galleryDoc = await adminDb.collection("tenants").doc(tenantId)
      .collection("galleries").doc(galleryId).get();
    if (!galleryDoc.exists) return Response.json({ error: "Gallery not found." }, { status: 404 });
    const gallery = galleryDoc.data();
    if (gallery.accessToken !== token) return Response.json({ error: "Gallery not found." }, { status: 404 });

    // 3) the booking is whatever THIS gallery references — never client input
    const bookingId = gallery.bookingId;
    if (!bookingId) return Response.json({ error: "No balance is due for this gallery." }, { status: 400 });
    const snap = await adminDb.collection("tenants").doc(tenantId)
      .collection("bookings").doc(bookingId).get();
    if (!snap.exists) return Response.json({ error: "No balance is due for this gallery." }, { status: 400 });
    const booking = snap.data();

    if (booking.balancePaid || booking.paidInFull) {
      return Response.json({ error: "Balance already paid" }, { status: 400 });
    }

    // 4) amount is computed server-side from the booking (never trusted from client).
    // The stored remainingBalance is an EXPECTED figure that can under-state the
    // true balance when a prior payment captured less than the booking owed (a
    // stale deposit link after a total edit). Reconcile against the payment
    // activity ledger — what Stripe ACTUALLY captured — so the balance charge is
    // (total − actually-collected) and never asks for too little.
    const bookingRef = adminDb.collection("tenants").doc(tenantId)
      .collection("bookings").doc(bookingId);
    const ledger = await loadCollectedCents(bookingRef);
    const recon = reconcileOutstanding({
      totalCents: Math.round((Number(booking.totalPrice) || 0) * 100),
      promoCents: Math.round((Number(booking.promoDiscount) || 0) * 100),
      storedRemainingCents: Math.round((Number(booking.remainingBalance) || 0) * 100),
      offlineCollectedCents: Math.round((Number(booking.offlinePaymentAmount) || 0) * 100),
      ledgerCollectedCents: ledger.hasLedger ? ledger.collectedCents : null,
    });
    const balanceCents = recon.outstandingCents;
    if (balanceCents < 50) {
      return Response.json({ error: "Balance too low to charge" }, { status: 400 });
    }

    // Optional client gratuity. A tip is voluntary money for the photographer on
    // TOP of the balance — it is NOT payment toward the service price, so it is
    // tracked separately (metadata.tipCents) and the reconciler strips it back
    // out when deciding whether the balance is covered (see lib/paymentReconcile).
    const tipCents = (() => {
      const t = Math.round(Number(body.tipCents) || 0);
      if (!Number.isFinite(t) || t <= 0) return 0;
      return Math.min(t, 1000000); // clamp to $10k to guard against bad input
    })();
    const chargeCents = balanceCents + tipCents;

    // 5) fail closed: require a verified Connect account (no platform fallback).
    // Resolve from the BOOKING's persisted architecture so a gallery balance on
    // a pre-migration booking stays on its original legacy account (spec §5).
    const tenantDoc = await adminDb.collection("tenants").doc(tenantId).get();
    const tenant    = tenantDoc.exists ? tenantDoc.data() : null;
    const bookingCtx = resolveBookingPaymentContext(booking, tenant);
    // Fail closed: a LEGACY balance may only route to a platform-funded
    // destination charge for a grandfathered/fee-exempt tenant. Every current
    // legacy booking belongs to such a tenant; this blocks a future new tenant
    // whose booking somehow persisted legacy from silently taking one.
    if (bookingCtx.architecture === "legacy" && !isLegacyGrandfatheredTenant({ ...(tenant || {}), id: tenantId })) {
      console.error(`[legacy-balance-intent] routing blocked — tenant=${tenantId} non-grandfathered legacy balance`);
      const { customerPaymentBlockedResponse } = await import("@/lib/connect");
      return customerPaymentBlockedResponse();
    }
    let connectedAccountId;
    try {
      if (bookingCtx.architecture === "direct") {
        const { requireTenantDirectAccount } = await import("@/lib/connect");
        connectedAccountId = bookingCtx.connectedAccountId;
        if (!connectedAccountId) throw new Error("Booking has no direct account context");
        await requireTenantDirectAccount({ paymentMigration: { state: "direct_enabled", directAccountId: connectedAccountId, directAccountVerified: true } });
      } else {
        const { requireTenantPaymentAccount } = await import("@/lib/connect");
        connectedAccountId = await requireTenantPaymentAccount(tenant);
      }
    } catch (e) {
      console.error(`[legacy-balance-intent] payment blocked — tenant=${tenantId} arch=${bookingCtx.architecture} reason=${e?.reason || e?.message}`);
      const { customerPaymentBlockedResponse } = await import("@/lib/connect");
      return customerPaymentBlockedResponse();
    }

    // 6) canonical per-plan fee + correct account context applied by the dispatcher
    const paymentIntent = await createTenantPaymentIntent({
      architecture: bookingCtx.architecture,
      amountCents: chargeCents,
      connectedAccountId,
      metadata: { bookingId, tenantId, galleryId, type: "balance", tipCents },
      description: paymentDescription("balance", { businessName: tenant?.businessName, address: booking.fullAddress }),
      receiptEmail: booking.clientEmail,
      planId: getEffectivePlan(tenant),
      // tip is part of the amount, so it must be part of the idempotency key —
      // otherwise adding a tip after a $0-tip attempt would return the old PI.
      idempotencyKey: `bal_${bookingId}_${balanceCents}_${tipCents}`,
    });

    return Response.json({
      clientSecret: paymentIntent.client_secret,
      architecture: bookingCtx.architecture,
      stripeAccount: bookingCtx.architecture === "direct" ? connectedAccountId : null,
    });
  } catch (err) {
    console.error("Balance intent error:", err);
    return Response.json({ error: "Failed to create payment" }, { status: 500 });
  }
}
