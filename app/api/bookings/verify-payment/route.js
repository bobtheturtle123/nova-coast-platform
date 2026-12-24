import { stripe } from "@/lib/stripe";
import { adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { rateLimit } from "@/lib/rateLimit";
import { getTenantById, getTenantBySlug } from "@/lib/tenants";
import { deliverBookingCreated } from "@/lib/bookingNotifications";
import { logPaymentActivity } from "@/lib/activityLog";
import { resolveBookingPaymentContext } from "@/lib/paymentArchitecture";
import { reconcilePayment, serviceCapturedCents, tipCentsForPayment } from "@/lib/paymentReconcile";

// Shortfall (captured less than owed): alert + activity record. The booking is
// deliberately left unsettled by reconcilePayment — this only surfaces it.
async function _alertShortfall({ tenantId, bookingId, pi, type, expectedCents, capturedCents }) {
  try {
    const { sendCriticalAlert } = await import("@/lib/alerts");
    await sendCriticalAlert({
      type: "payment_shortfall",
      tenantId, bookingId, paymentId: pi?.id || null,
      expected: { type, owedCents: expectedCents },
      actual:   { capturedCents },
      amountCents: capturedCents,
      message: `payment_shortfall: ${type} payment captured ${capturedCents}¢ but ${expectedCents}¢ was owed — booking left unsettled (short ${Math.max(0, expectedCents - capturedCents)}¢).`,
    });
  } catch (e) { console.error("[verify-payment] shortfall alert failed:", e?.message || e); }
  logPaymentActivity(tenantId, bookingId, {
    paymentType: "shortfall", status: "underpaid",
    grossCents: capturedCents, piId: pi?.id || null,
    source: "payment verification (capture reconciliation)",
    idKey: `shortfall_${pi?.id || bookingId}`,
  });
}

export async function POST(req) {
  // 20 attempts per IP per hour — prevents payment intent probing
  const rl = await rateLimit(req, "verify-payment", 20, 3600);
  if (rl.limited) return Response.json({ error: "Too many requests" }, { status: 429 });

  try {
    const { bookingId, paymentIntentId, slug } = await req.json();
    if (!bookingId || !paymentIntentId) {
      return Response.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Validate IDs look reasonable before hitting Stripe
    if (!/^[a-zA-Z0-9_-]{5,100}$/.test(bookingId) || !/^pi_[a-zA-Z0-9_]{10,}$/.test(paymentIntentId)) {
      return Response.json({ error: "Invalid parameters" }, { status: 400 });
    }

    // ── Resolve architecture + Stripe account context ────────────────────────
    // DIRECT charges live on the tenant's CONNECTED account, so the PI must be
    // retrieved there. We resolve the account from the BOOKING's own persisted
    // context — never a client-supplied account id (§12). The storefront `slug`
    // (sent by the booking page) resolves server-side to the tenant; the booking
    // itself tells us whether it is a direct or legacy charge. A missing slug or
    // missing architecture metadata falls back to legacy platform retrieval —
    // what every historical booking truly is (§5).
    let pi, tenantId, booking, bookingRef, type;
    let directChargeAccount = null;

    let preTenant = null, preBooking = null, preCtx = null;
    if (slug && typeof slug === "string") {
      preTenant = await getTenantBySlug(slug);
      if (preTenant?.id) {
        const ref = adminDb.collection("tenants").doc(preTenant.id)
          .collection("bookings").doc(bookingId);
        const snap = await ref.get();
        if (snap.exists) {
          preBooking = snap.data();
          preCtx = resolveBookingPaymentContext(preBooking, preTenant);
        }
      }
    }

    if (preCtx && preCtx.architecture === "direct" && preCtx.connectedAccountId) {
      // DIRECT — retrieve the PI on the tenant's connected account.
      tenantId = preTenant.id;
      booking = preBooking;
      bookingRef = adminDb.collection("tenants").doc(tenantId)
        .collection("bookings").doc(bookingId);
      pi = await stripe.paymentIntents.retrieve(paymentIntentId, { stripeAccount: preCtx.connectedAccountId });
      if (pi.metadata?.bookingId !== bookingId ||
          (pi.metadata?.tenantId && pi.metadata.tenantId !== tenantId)) {
        return Response.json({ error: "Payment intent mismatch" }, { status: 400 });
      }
      if (pi.status !== "succeeded") {
        return Response.json({ error: "Payment not completed", piStatus: pi.status }, { status: 400 });
      }
      type = pi.metadata?.type;
      const { verifyDirectChargeRouting } = await import("@/lib/connect");
      const routing = verifyDirectChargeRouting(pi, {
        expectedAccount: preCtx.connectedAccountId,
        expectedFeeCents: null,
        chargedAccount: preCtx.connectedAccountId,
      });
      if (!routing.ok) {
        const { sendCriticalAlert } = await import("@/lib/alerts");
        await sendCriticalAlert({
          type: "direct_payment_routing_mismatch",
          tenantId, bookingId, paymentId: pi.id,
          expected: { account: preCtx.connectedAccountId },
          actual:   { destination: pi.transfer_data?.destination || null, feeCents: pi.application_fee_amount ?? null },
          amountCents: pi.amount_received ?? pi.amount ?? 0,
          message: `verify-payment blocked (direct): ${routing.mismatches.join("; ")}`,
        });
        logPaymentActivity(tenantId, bookingId, {
          paymentType: "blocked", status: "routing_failed",
          grossCents: pi.amount_received ?? pi.amount ?? 0,
          piId: pi.id, source: "payment verification (direct routing)",
          idKey: `routingfail_${pi.id}`,
        });
        return Response.json({ error: "Payment could not be verified. Please contact the studio." }, { status: 409 });
      }
      directChargeAccount = preCtx.connectedAccountId;
    } else {
      // LEGACY — retrieve on the platform account (historical + current legacy).
      // Server-authoritative; metadata was set server-side at PI creation.
      pi = await stripe.paymentIntents.retrieve(paymentIntentId);
      if (pi.metadata?.bookingId !== bookingId) {
        return Response.json({ error: "Payment intent mismatch" }, { status: 400 });
      }
      if (pi.status !== "succeeded") {
        return Response.json({ error: "Payment not completed", piStatus: pi.status }, { status: 400 });
      }
      tenantId = pi.metadata?.tenantId;
      type = pi.metadata?.type;
      if (!tenantId) return Response.json({ error: "Missing tenantId in payment metadata" }, { status: 400 });

      bookingRef = adminDb.collection("tenants").doc(tenantId)
        .collection("bookings").doc(bookingId);
      const bookingDoc = await bookingRef.get();
      if (!bookingDoc.exists) return Response.json({ error: "Booking not found" }, { status: 404 });
      booking = bookingDoc.data();

      // Routing verification — never finalize a tenant client payment that
      // didn't route to the tenant's verified connected account.
      const routingTenantDoc = await adminDb.collection("tenants").doc(tenantId).get();
      const expectedAcct = routingTenantDoc.data()?.stripeConnectAccountId || null;
      const { verifyPiRouting } = await import("@/lib/connect");
      const routing = verifyPiRouting(pi, expectedAcct);
      if (!routing.ok) {
        const { sendCriticalAlert } = await import("@/lib/alerts");
        await sendCriticalAlert({
          type: routing.destination ? "payment_destination_mismatch" : "platform_only_payment",
          tenantId, bookingId, paymentId: pi.id,
          expected: { destination: expectedAcct },
          actual:   { destination: routing.destination, feeCents: pi.application_fee_amount ?? null },
          amountCents: pi.amount_received ?? pi.amount ?? 0,
          message: `verify-payment blocked from finalizing: ${routing.mismatches.join("; ")}`,
        });
        logPaymentActivity(tenantId, bookingId, {
          paymentType: "blocked", status: "routing_failed",
          grossCents: pi.amount_received ?? pi.amount ?? 0,
          piId: pi.id, source: "payment verification (routing)",
          idKey: `routingfail_${pi.id}`,
        });
        return Response.json({ error: "Payment could not be verified. Please contact the studio." }, { status: 409 });
      }
    }

    // Keyed on the PaymentIntent id — merges with the webhook's entry instead
    // of duplicating when both this fallback and the webhook process the payment.
    const logPi = (paymentType) => logPaymentActivity(tenantId, bookingId, {
      paymentType,
      payerName:  booking.clientName  || null,
      payerEmail: booking.clientEmail || pi.receipt_email || null,
      grossCents: pi.amount_received ?? pi.amount ?? 0,
      tipCents:   tipCentsForPayment(pi, booking, paymentType),
      feeCents:   pi.application_fee_amount ?? null,
      currency:   pi.currency || "usd",
      piId:       pi.id,
      chargeId:   typeof pi.latest_charge === "string" ? pi.latest_charge : null,
      connectedAccountId: directChargeAccount || pi.transfer_data?.destination || null,
      source:     "payment verification",
      address:    booking.fullAddress || booking.address || null,
      method:     "card",
    });

    if (type === "deposit") {
      // Exclude any tip — a tip is not payment toward the service price.
      const depCaptured = serviceCapturedCents(pi, booking, "deposit", pi.amount_received ?? pi.amount ?? 0);
      let depShortfall = null;
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists) return;
        const data = snap.data();
        if ((data.settledPaymentIntentIds || []).includes(pi.id)) return;
        if (data.depositPaid) return;
        const r = reconcilePayment({
          type: "deposit",
          capturedCents: depCaptured,
          expectedOwedCents: Math.round((data.depositAmount || 0) * 100),
          totalCents: Math.round((data.totalPrice || 0) * 100),
        });
        tx.update(bookingRef, {
          ...r.updates,
          stripeDepositIntentId: pi.id,
          settledPaymentIntentIds: FieldValue.arrayUnion(pi.id),
        });
        if (!r.covered) depShortfall = { expected: Math.round((data.depositAmount || 0) * 100), captured: r.capturedCents };
      });
      if (depShortfall) await _alertShortfall({ tenantId, bookingId, pi, type: "deposit", expectedCents: depShortfall.expected, capturedCents: depShortfall.captured });
      logPi("deposit");
      // Notifications are gated by the independent claim guard (lib/notificationGuard),
      // NOT the depositPaid flag, so a prior path (webhook/verify-session) that
      // marked the booking paid but FAILED to send is recovered and retried here
      // instead of being permanently suppressed (Q6/Q7). _sendReceipt dedups on
      // the PaymentIntent id; logPi merges on the same key — both safe to re-run.
      deliverBookingCreated({ tenantId, bookingRef, booking: { ...booking, depositPaid: true }, logPrefix: "verify-payment" });
      _sendReceipt(tenantId, { ...booking, id: bookingId }, "deposit", pi);
      return Response.json({ ok: true, paidInFull: false });
    }

    if (type === "full") {
      const fullCaptured = serviceCapturedCents(pi, booking, "full", pi.amount_received ?? pi.amount ?? 0);
      let fullCovered = false;
      let fullShortfall = null;
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists) return;
        const data = snap.data();
        if ((data.settledPaymentIntentIds || []).includes(pi.id)) return;
        if (data.paidInFull) { fullCovered = true; return; }
        const r = reconcilePayment({
          type: "full",
          capturedCents: fullCaptured,
          expectedOwedCents: Math.round((data.totalPrice || 0) * 100),
          totalCents: Math.round((data.totalPrice || 0) * 100),
        });
        tx.update(bookingRef, {
          ...r.updates,
          stripeDepositIntentId: pi.id,
          settledPaymentIntentIds: FieldValue.arrayUnion(pi.id),
        });
        fullCovered = r.covered;
        if (!r.covered) fullShortfall = { expected: Math.round((data.totalPrice || 0) * 100), captured: r.capturedCents };
      });
      if (fullShortfall) await _alertShortfall({ tenantId, bookingId, pi, type: "full", expectedCents: fullShortfall.expected, capturedCents: fullShortfall.captured });
      logPi("full");
      // See the deposit block: notifications are claim-guarded, not flag-gated.
      deliverBookingCreated({ tenantId, bookingRef, booking: { ...booking, depositPaid: true, paidInFull: fullCovered }, logPrefix: "verify-payment" });
      _sendReceipt(tenantId, { ...booking, id: bookingId }, "full", pi);
      return Response.json({ ok: true, paidInFull: fullCovered });
    }

    if (type === "balance") {
      let shouldNotify = false;
      let galleryId = null;
      let balCovered = false;
      let balShortfall = null;
      const balCaptured = serviceCapturedCents(pi, booking, "balance", pi.amount_received ?? pi.amount ?? 0);
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists) return;
        const data = snap.data();
        if ((data.settledPaymentIntentIds || []).includes(pi.id)) return;
        if (data.balancePaid) return;
        const expectedCents = Math.round((data.remainingBalance || 0) * 100);
        const r = reconcilePayment({
          type: "balance",
          capturedCents: balCaptured,
          expectedOwedCents: expectedCents,
          totalCents: Math.round((data.totalPrice || 0) * 100),
          currentRemainingCents: expectedCents,
        });
        tx.update(bookingRef, {
          ...r.updates,
          stripeBalanceIntentId: pi.id,
          settledPaymentIntentIds: FieldValue.arrayUnion(pi.id),
        });
        shouldNotify = true;
        balCovered = r.covered;
        if (r.unlockGallery) galleryId = data.galleryId || null;
        if (!r.covered) balShortfall = { expected: expectedCents, captured: r.capturedCents };
      });
      const paidAmount = balCaptured / 100;
      if (balShortfall) await _alertShortfall({ tenantId, bookingId, pi, type: "balance", expectedCents: balShortfall.expected, capturedCents: balShortfall.captured });
      if (galleryId) {
        await adminDb
          .collection("tenants").doc(tenantId)
          .collection("galleries").doc(galleryId)
          .update({ unlocked: true, unlockedAt: new Date() }).catch(() => {});
        // Record the payment in the gallery's activity log, with who paid.
        if (shouldNotify) {
          adminDb
            .collection("tenants").doc(tenantId)
            .collection("galleries").doc(galleryId)
            .collection("activityLog")
            .add({
              event: "payment",
              amount: paidAmount,
              viewerEmail: booking.clientEmail || pi.receipt_email || null,
              viewerName:  booking.clientName || null,
              timestamp: new Date(),
            }).catch(() => {});
        }
      }
      logPi("balance");
      if (shouldNotify) {
        // Receipt reflects the amount actually captured, so send it whenever a
        // new balance payment settled — covered or short.
        _sendReceipt(tenantId, { ...booking, id: bookingId }, "balance", pi);
        if (balCovered) {
          console.log(`[verify-payment] balance confirmed bookingId=${bookingId}`);
          // Only tell the tenant the balance is fully paid when it actually is.
          _notifyBalancePaid(tenantId, bookingId, booking, paidAmount);
        } else {
          console.log(`[verify-payment] balance UNDERPAID bookingId=${bookingId} captured=${balCaptured}`);
        }
      } else {
        console.log(`[verify-payment] balance already recorded bookingId=${bookingId}`);
      }
      return Response.json({ ok: true, paidInFull: balCovered });
    }

    console.log(`[verify-payment] no update needed bookingId=${bookingId} type=${type}`);
    return Response.json({ ok: true, paidInFull: booking.paidInFull || false });
  } catch (err) {
    console.error("Verify payment error:", err);
    return Response.json({ error: "Verification failed" }, { status: 500 });
  }
}

// Fire a tenant-branded receipt best-effort (§11). De-duplicated in
// lib/receipts on the PaymentIntent id, so the webhook and this fallback never
// both send. Non-blocking — a receipt failure never affects the response.
function _sendReceipt(tenantId, booking, type, pi) {
  import("@/lib/receipts").then(({ sendReceiptOnce, receiptKindForType }) =>
    sendReceiptOnce({
      tenantId,
      booking,
      kind: receiptKindForType(type),
      amountPaidCents: pi.amount_received ?? pi.amount ?? 0,
      dedupKey: `receipt_${type}_${pi.id}`,
      paymentMethodBrand: "card",
      paymentMethodLast4: "",
      paymentDateISO: new Date().toISOString(),
      chargeOrPiId: typeof pi.latest_charge === "string" ? pi.latest_charge : pi.id,
    })
  ).catch((e) => console.error("[verify-payment] receipt send failed (non-fatal):", e?.message || e));
}

// (Booking-created notifications are delivered via the shared, claim-guarded
// deliverBookingCreated() in lib/bookingNotifications — see the deposit/full
// handlers above.)

// Notify the tenant that a client/agent paid their balance. (The activity-log
// entry is written by logPi("balance") with an idempotent key — no keyless
// duplicate here.)
async function _notifyBalancePaid(tenantId, bookingId, booking, amount) {
  const address = booking.fullAddress || booking.address || "a listing";
  const who     = booking.clientName || booking.clientEmail || "The client";
  try {
    const tenant = await getTenantById(tenantId);
    const ownerEmail = tenant?.email;
    const key = process.env.RESEND_API_KEY;
    if (ownerEmail && key) {
      const { Resend } = await import("resend");
      await new Resend(key).emails.send({
        from: `KyoriaOS <${process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com"}>`,
        to: ownerEmail,
        subject: `Payment received — $${Number(amount).toLocaleString()} for ${address}`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:28px 24px"><h2 style="color:#16a34a;margin:0 0 12px">Balance paid ✓</h2><p style="color:#555"><strong>${who}</strong> just paid the remaining balance of <strong>$${Number(amount).toLocaleString()}</strong> for <strong>${address}</strong>. The gallery is now unlocked.</p></div>`,
      }).catch(() => {});
    }
  } catch (e) {
    console.error("[verify-payment] _notifyBalancePaid error (non-fatal):", e?.message || e);
  }
}
