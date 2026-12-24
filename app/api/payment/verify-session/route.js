import { stripe } from "@/lib/stripe";
import { adminDb } from "@/lib/firebase-admin";
import { rateLimit } from "@/lib/rateLimit";
import { getTenantBySlug } from "@/lib/tenants";
import { deliverBookingCreated } from "@/lib/bookingNotifications";
import { logPaymentActivity } from "@/lib/activityLog";
import { resolveBookingPaymentContext } from "@/lib/paymentArchitecture";
import { reconcilePayment, serviceCapturedCents } from "@/lib/paymentReconcile";

// POST /api/payment/verify-session
// Called from the /payment-success page as a belt-and-suspenders fallback
// in case the Stripe webhook hasn't fired yet.
export async function POST(req) {
  const rl = await rateLimit(req, "verify-session", 30, 3600);
  if (rl.limited) return Response.json({ error: "Too many requests" }, { status: 429 });

  try {
    const { sessionId, bookingId, slug } = await req.json();

    if (!sessionId || !bookingId) {
      return Response.json({ error: "Missing required fields" }, { status: 400 });
    }
    if (!/^cs_(live|test)_[a-zA-Z0-9_#%]{10,}/.test(sessionId)) {
      return Response.json({ error: "Invalid session ID" }, { status: 400 });
    }
    if (!/^[a-zA-Z0-9_-]{5,100}$/.test(bookingId)) {
      return Response.json({ error: "Invalid booking ID" }, { status: 400 });
    }

    // ── Resolve architecture + Stripe account context ────────────────────────
    // DIRECT checkout sessions (and their PaymentIntents) live on the tenant's
    // CONNECTED account, so they must be retrieved there. We resolve the account
    // from the BOOKING's own persisted context — never a client-supplied account
    // id (§12). The storefront `slug` resolves server-side to the tenant; the
    // booking tells us direct vs legacy. Missing slug/architecture → legacy
    // platform retrieval (§5).
    let session, tenantId, booking, bookingRef, type, sessionPi = null;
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

    const retrieveOpts = (preCtx && preCtx.architecture === "direct" && preCtx.connectedAccountId)
      ? { stripeAccount: preCtx.connectedAccountId }
      : undefined;

    session = await stripe.checkout.sessions.retrieve(sessionId, retrieveOpts);

    // Security: verify the session metadata matches the claimed bookingId
    if (session.metadata?.bookingId !== bookingId) {
      return Response.json({ error: "Session mismatch" }, { status: 400 });
    }
    if (session.payment_status !== "paid") {
      return Response.json({ error: "Payment not completed", status: session.payment_status }, { status: 400 });
    }

    type = session.metadata?.type;

    if (retrieveOpts) {
      // DIRECT — booking resolved from the trusted slug→tenant→booking path.
      tenantId = preTenant.id;
      booking = preBooking;
      if (session.metadata?.tenantId && session.metadata.tenantId !== tenantId) {
        return Response.json({ error: "Session mismatch" }, { status: 400 });
      }
    } else {
      tenantId = session.metadata?.tenantId;
      if (!tenantId) return Response.json({ error: "Missing tenantId in session metadata" }, { status: 400 });
    }

    bookingRef = adminDb
      .collection("tenants").doc(tenantId)
      .collection("bookings").doc(bookingId);

    if (!booking) {
      const bookingDoc = await bookingRef.get();
      if (!bookingDoc.exists) return Response.json({ error: "Booking not found" }, { status: 404 });
      booking = bookingDoc.data();
    }

    // Retrieve the session's PaymentIntent once — used for routing
    // verification AND the activity entry. For direct charges it lives on the
    // connected account, so retrieve it there too.
    try {
      if (session.payment_intent) {
        sessionPi = await stripe.paymentIntents.retrieve(
          typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent.id,
          retrieveOpts
        );
      }
    } catch {}

    // Routing verification — never finalize a tenant client payment that
    // didn't route to the tenant's verified connected account.
    if (retrieveOpts) {
      // DIRECT — the charge must live ON the connected account.
      const { verifyDirectChargeRouting } = await import("@/lib/connect");
      const routing = verifyDirectChargeRouting(sessionPi, {
        expectedAccount: preCtx.connectedAccountId,
        expectedFeeCents: null,
        chargedAccount: preCtx.connectedAccountId,
      });
      if (!routing.ok) {
        const { sendCriticalAlert } = await import("@/lib/alerts");
        await sendCriticalAlert({
          type: "direct_payment_routing_mismatch",
          tenantId, bookingId, paymentId: sessionPi?.id || session.id,
          expected: { account: preCtx.connectedAccountId },
          actual:   { destination: sessionPi?.transfer_data?.destination || null, feeCents: sessionPi?.application_fee_amount ?? null },
          amountCents: session.amount_total ?? 0,
          message: `verify-session blocked (direct): ${routing.mismatches.join("; ")}`,
        });
        logPaymentActivity(tenantId, bookingId, {
          paymentType: "blocked", status: "routing_failed",
          grossCents: session.amount_total ?? 0,
          piId: sessionPi?.id || null, sessionId: session.id,
          source: "session verification (direct routing)",
          idKey: `routingfail_${sessionPi?.id || session.id}`,
        });
        return Response.json({ error: "Payment could not be verified. Please contact the studio." }, { status: 409 });
      }
      directChargeAccount = preCtx.connectedAccountId;
    } else {
      const routingTenantDoc = await adminDb.collection("tenants").doc(tenantId).get();
      const expectedAcct = routingTenantDoc.data()?.stripeConnectAccountId || null;
      const { verifyPiRouting } = await import("@/lib/connect");
      const routing = verifyPiRouting(sessionPi, expectedAcct);
      if (!routing.ok) {
        const { sendCriticalAlert } = await import("@/lib/alerts");
        await sendCriticalAlert({
          type: routing.destination ? "payment_destination_mismatch" : "platform_only_payment",
          tenantId, bookingId, paymentId: sessionPi?.id || session.id,
          expected: { destination: expectedAcct },
          actual:   { destination: routing.destination, feeCents: sessionPi?.application_fee_amount ?? null },
          amountCents: session.amount_total ?? 0,
          message: `verify-session blocked from finalizing: ${routing.mismatches.join("; ")}`,
        });
        logPaymentActivity(tenantId, bookingId, {
          paymentType: "blocked", status: "routing_failed",
          grossCents: session.amount_total ?? 0,
          piId: sessionPi?.id || null, sessionId: session.id,
          source: "session verification (routing)",
          idKey: `routingfail_${sessionPi?.id || session.id}`,
        });
        return Response.json({ error: "Payment could not be verified. Please contact the studio." }, { status: 409 });
      }
    }

    // Keyed on the session's PaymentIntent — merges with the webhook's entry
    // instead of duplicating when both process the same payment (or the client
    // refreshes the success page).
    const logSess = async (paymentType) => {
      const pi = sessionPi;
      return logPaymentActivity(tenantId, bookingId, {
        paymentType,
        payerName:  booking.clientName  || session.metadata?.clientName || null,
        payerEmail: booking.clientEmail || session.customer_details?.email || null,
        grossCents: pi?.amount_received ?? session.amount_total ?? 0,
        tipCents:   0,
        feeCents:   pi?.application_fee_amount ?? null,
        currency:   session.currency || "usd",
        piId:       pi?.id || (typeof session.payment_intent === "string" ? session.payment_intent : null),
        sessionId:  session.id,
        chargeId:   typeof pi?.latest_charge === "string" ? pi.latest_charge : null,
        connectedAccountId: directChargeAccount || pi?.transfer_data?.destination || null,
        source:     "session verification",
        address:    booking.fullAddress || booking.address || null,
        method:     "card",
      });
    };

    if (type === "deposit") {
      // Reconcile against what Stripe ACTUALLY captured, never the doc's expected
      // depositAmount. If the total/deposit was edited upward after the deposit
      // link was issued, the stale link still captured the OLD (smaller) amount;
      // crediting the new deposit figure would over-credit the client and
      // understate the balance. serviceCapturedCents strips any tip.
      const depCapturedCents = session.amount_total ?? sessionPi?.amount_received ?? 0;
      let depShortfall = null;
      let depUnlockGalleryId = null;
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists || snap.data().depositPaid) return;
        const data = snap.data();
        const depServiceCaptured = serviceCapturedCents(sessionPi, data, "deposit", depCapturedCents);
        const r = reconcilePayment({
          type: "deposit",
          capturedCents: depServiceCaptured,
          expectedOwedCents: Math.round((data.depositAmount || 0) * 100),
          totalCents: Math.round((data.totalPrice || 0) * 100),
        });
        tx.update(bookingRef, {
          ...r.updates,
          stripeDepositSessionId: session.id,
        });
        if (!r.covered) depShortfall = { expected: Math.round((data.depositAmount || 0) * 100), captured: r.capturedCents };
        if (r.unlockGallery) depUnlockGalleryId = data.galleryId || null;
      });
      // A deposit that happened to cover the whole total unlocks the gallery.
      if (depUnlockGalleryId) {
        await adminDb.collection("tenants").doc(tenantId).collection("galleries").doc(depUnlockGalleryId)
          .update({ unlocked: true, unlockedAt: new Date(), contentLockedAt: null }).catch(() => {});
      }
      if (depShortfall) {
        await _alertShortfall({ tenantId, bookingId, pi: sessionPi || { id: session.id }, type: "deposit", expectedCents: depShortfall.expected, capturedCents: depShortfall.captured });
      }
      // Notifications gated by the independent claim guard, not the depositPaid
      // flag, so a prior path (webhook/verify-payment) that marked paid but
      // failed to notify is recovered and retried here (Q6/Q7). _sendReceipt
      // dedups on the PaymentIntent/session id.
      deliverBookingCreated({ tenantId, bookingRef, booking: { ...booking, depositPaid: true }, logPrefix: "verify-session" });
      _sendReceipt(tenantId, { ...booking, id: bookingId }, "deposit", sessionPi, session);
      await logSess("deposit");
      return Response.json({ ok: true, type: "deposit" });
    }

    if (type === "balance") {
      // Reconcile against the captured amount. A stale/partial balance link that
      // captured less than the outstanding balance must reduce what is owed
      // WITHOUT marking the booking fully paid or unlocking the gallery.
      const balCapturedCents = session.amount_total ?? sessionPi?.amount_received ?? 0;
      let shouldNotify = false;
      let balCovered = false;
      let galleryId = null;
      let balShortfall = null;
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists || snap.data().balancePaid) return;
        const data = snap.data();
        const expectedCents = Math.round((data.remainingBalance || 0) * 100);
        const balServiceCaptured = serviceCapturedCents(sessionPi, data, "balance", balCapturedCents);
        const r = reconcilePayment({
          type: "balance",
          capturedCents: balServiceCaptured,
          expectedOwedCents: expectedCents,
          totalCents: Math.round((data.totalPrice || 0) * 100),
          currentRemainingCents: expectedCents,
        });
        tx.update(bookingRef, {
          ...r.updates,
          stripeBalanceSessionId: session.id,
        });
        shouldNotify = true;
        balCovered = r.covered;
        if (r.unlockGallery) galleryId = data.galleryId || null;
        if (!r.covered) balShortfall = { expected: expectedCents, captured: r.capturedCents };
      });
      if (galleryId) {
        await adminDb
          .collection("tenants").doc(tenantId)
          .collection("galleries").doc(galleryId)
          .update({ unlocked: true, unlockedAt: new Date(), contentLockedAt: null });
      }
      if (balShortfall) {
        await _alertShortfall({ tenantId, bookingId, pi: sessionPi || { id: session.id }, type: "balance", expectedCents: balShortfall.expected, capturedCents: balShortfall.captured });
      }
      if (shouldNotify) {
        console.log(`[verify-session] balance recorded bookingId=${bookingId} covered=${balCovered}`);
        _sendReceipt(tenantId, { ...booking, id: bookingId }, "balance", sessionPi, session);
      } else {
        console.log(`[verify-session] balance already recorded bookingId=${bookingId}`);
      }
      await logSess("balance");
      return Response.json({ ok: true, type: "balance" });
    }

    if (type === "full") {
      // Invoice "pay full" checkout — mirrors the webhook's "full" handler.
      // Reconcile against the captured amount: a stale link that captured less
      // than the total must record the real amount and keep the remainder owed
      // WITHOUT completing the booking or unlocking the gallery.
      const fullCapturedCents = session.amount_total ?? sessionPi?.amount_received ?? 0;
      let galleryId = null;
      let fullCovered = false;
      let fullShortfall = null;
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists || snap.data().paidInFull) return;
        const data = snap.data();
        const fullServiceCaptured = serviceCapturedCents(sessionPi, data, "full", fullCapturedCents);
        const r = reconcilePayment({
          type: "full",
          capturedCents: fullServiceCaptured,
          expectedOwedCents: Math.round((data.totalPrice || 0) * 100),
          totalCents: Math.round((data.totalPrice || 0) * 100),
        });
        tx.update(bookingRef, {
          ...r.updates,
          stripeFullSessionId: session.id,
        });
        fullCovered = r.covered;
        if (r.unlockGallery) galleryId = data.galleryId || null;
        if (!r.covered) fullShortfall = { expected: Math.round((data.totalPrice || 0) * 100), captured: r.capturedCents };
      });
      if (galleryId) {
        await adminDb
          .collection("tenants").doc(tenantId)
          .collection("galleries").doc(galleryId)
          .update({ unlocked: true, unlockedAt: new Date(), contentLockedAt: null })
          .catch(() => {});
      }
      if (fullShortfall) {
        await _alertShortfall({ tenantId, bookingId, pi: sessionPi || { id: session.id }, type: "full", expectedCents: fullShortfall.expected, capturedCents: fullShortfall.captured });
      }
      // See the deposit block: notifications are claim-guarded, not flag-gated.
      // Only claim paidInFull in the notification payload when truly covered.
      deliverBookingCreated({ tenantId, bookingRef, booking: { ...booking, depositPaid: true, paidInFull: fullCovered }, logPrefix: "verify-session" });
      _sendReceipt(tenantId, { ...booking, id: bookingId }, "full", sessionPi, session);
      await logSess("full");
      return Response.json({ ok: true, type: "full" });
    }

    return Response.json({ ok: true, type });
  } catch (err) {
    console.error("[verify-session] error:", err);
    return Response.json({ error: "Verification failed" }, { status: 500 });
  }
}

// A finalized payment captured LESS than the booking owed (e.g. a stale payment
// link was paid after the total was edited upward). The booking is deliberately
// NOT marked complete / the gallery stays locked; alert the studio + leave an
// immutable activity-trail record so the shortfall can be collected. Mirrors the
// webhook's alertPaymentShortfall. Never throws.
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
  } catch (e) { console.error("[verify-session] shortfall alert failed:", e?.message || e); }
  try {
    logPaymentActivity(tenantId, bookingId, {
      paymentType: "shortfall",
      status:      "underpaid",
      grossCents:  capturedCents,
      piId:        pi?.id || null,
      source:      "session verification (capture reconciliation)",
      idKey:       `shortfall_${pi?.id || bookingId}`,
    });
  } catch (e) { console.error("[verify-session] shortfall log failed:", e?.message || e); }
}

// Tenant-branded receipt (§11), best-effort + de-duplicated in lib/receipts on
// the PaymentIntent id (falls back to the session id), so the webhook and this
// fallback never both send. Non-blocking.
function _sendReceipt(tenantId, booking, type, sessionPi, session) {
  const piId = sessionPi?.id
    || (typeof session?.payment_intent === "string" ? session.payment_intent : null)
    || session?.id;
  const amountPaidCents = sessionPi?.amount_received ?? session?.amount_total ?? 0;
  import("@/lib/receipts").then(({ sendReceiptOnce, receiptKindForType }) =>
    sendReceiptOnce({
      tenantId,
      booking,
      kind: receiptKindForType(type),
      amountPaidCents,
      dedupKey: `receipt_${type}_${piId}`,
      paymentMethodBrand: "card",
      paymentMethodLast4: "",
      paymentDateISO: new Date().toISOString(),
      chargeOrPiId: typeof sessionPi?.latest_charge === "string" ? sessionPi.latest_charge : piId,
    })
  ).catch((e) => console.error("[verify-session] receipt send failed (non-fatal):", e?.message || e));
}

// (Booking-created notifications are delivered via the shared, claim-guarded
// deliverBookingCreated() in lib/bookingNotifications — see the deposit/full
// handlers above.)
