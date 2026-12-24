import { stripe, ADDON_PRICE_IDS } from "@/lib/stripe";
import { adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { getTenantById } from "@/lib/tenants";
import { notifyTenant } from "@/lib/notify";
import { sendBookingConfirmedSms } from "@/lib/sms";
import { deliverBookingCreated } from "@/lib/bookingNotifications";
import { getTenantByStripeCustomerId, triggerReferralReward, applyPendingReferralCredits } from "@/lib/referral";
import { logPaymentActivity } from "@/lib/activityLog";
import { reconcilePayment, serviceCapturedCents, tipCentsForPayment } from "@/lib/paymentReconcile";

// A finalized payment captured LESS than the booking owed (e.g. a stale payment
// link was paid after the total was edited upward). The booking is deliberately
// NOT marked complete / the gallery stays locked; alert the studio + leave an
// immutable activity-trail record so the shortfall can be collected.
async function alertPaymentShortfall({ tenantId, bookingId, pi, type, expectedCents, capturedCents }) {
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
  } catch (e) { console.error("[stripe/webhook] shortfall alert failed:", e?.message || e); }
  logPaymentActivity(tenantId, bookingId, {
    paymentType: "shortfall",
    status:      "underpaid",
    grossCents:  capturedCents,
    piId:        pi?.id || null,
    source:      "stripe webhook (capture reconciliation)",
    idKey:       `shortfall_${pi?.id || bookingId}`,
  });
}

// tipCentsForPayment / serviceCapturedCents (tip-exclusion so a tip never masks
// a service-price shortfall) are shared with verify-payment — see
// lib/paymentReconcile.js.

// Idempotent payment activity entry from a PaymentIntent (fire-and-forget —
// deterministic doc key means webhook retries and the success-page fallback
// all land on the same entry).
function logPiActivity(tenantId, bookingId, booking, pi, paymentType, { sessionId = null, source = "stripe webhook", connectedAccountId = null } = {}) {
  logPaymentActivity(tenantId, bookingId, {
    paymentType,
    payerName:  booking?.clientName  || pi.metadata?.clientName || null,
    payerEmail: booking?.clientEmail || pi.receipt_email || null,
    grossCents: pi.amount_received ?? pi.amount ?? 0,
    // Record the tip portion so the ledger's "collected toward service" math
    // (gross − tip) is correct on every stage, including a tip added at balance.
    tipCents:   tipCentsForPayment(pi, booking, paymentType),
    feeCents:   pi.application_fee_amount ?? null,
    currency:   pi.currency || "usd",
    status:     paymentType === "failed" ? "failed" : "succeeded",
    piId:       pi.id,
    sessionId,
    chargeId:   typeof pi.latest_charge === "string" ? pi.latest_charge : null,
    // Legacy (destination) charges carry the connected account in transfer_data;
    // DIRECT charges live ON the connected account, so the caller passes it in.
    connectedAccountId: connectedAccountId || pi.transfer_data?.destination || null,
    source,
    address:    booking?.fullAddress || booking?.address || null,
    method:     "card",
  });
}

// Fire-and-forget branded receipt send. De-duplicated in Firestore by
// sendReceiptOnce (same dedupKey as the verify-route fallback) so the webhook
// and the success-page fallback never both email the customer. Never throws —
// a receipt failure must not fail the webhook or block the booking update.
async function sendReceiptBestEffort({ tenantId, booking, type, amountPaidCents, chargeOrPiId, dedupKey, paymentMethodBrand = null, paymentMethodLast4 = null }) {
  try {
    const { sendReceiptOnce, receiptKindForType } = await import("@/lib/receipts");
    await sendReceiptOnce({
      tenantId,
      booking,
      kind: receiptKindForType(type),
      amountPaidCents,
      dedupKey,
      chargeOrPiId,
      paymentMethodBrand,
      paymentMethodLast4,
    });
  } catch (e) {
    console.error(`[stripe/webhook] receipt send FAILED (type=${type}):`, e?.message || e);
  }
}

// ── Dispute (chargeback) handling — spec "DISPUTE MANAGEMENT" ────────────────
// Records the dispute for BOTH architectures (legacy=platform, direct=connected
// account), updates the booking, and notifies the tenant + platform admin. It
// NEVER accepts a dispute, submits evidence, or moves money. Out-of-order and
// duplicate events are made safe via a Firestore dispute doc (status-rank +
// event-time guard) and a per-transition notification claim. Never throws —
// a notification failure must not fail the webhook (Stripe would retry).
async function handleDisputeEvent(event) {
  const dispute = event.data.object || {};
  const eventAccount = event.account || null; // acct_… for DIRECT, null for LEGACY
  const reqOpts = eventAccount ? { stripeAccount: eventAccount } : undefined;

  const {
    normalizeDisputeRecord, shouldApplyDisputeUpdate, disputeNotificationPlan, isTerminalDisputeStatus,
  } = await import("@/lib/disputes");
  const { resolveBookingPaymentContext } = await import("@/lib/paymentArchitecture");
  const { externalSideEffectsAllowed } = await import("@/lib/sandboxGuard");

  // Our booking/tenant metadata lives on the PaymentIntent; fall back to the
  // charge. Retrieve on the correct account for DIRECT disputes.
  let meta = {};
  try {
    const piId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
    if (piId) meta = (await stripe.paymentIntents.retrieve(piId, reqOpts))?.metadata || {};
  } catch { /* fall through to charge */ }
  if (!meta.bookingId || !meta.tenantId) {
    try {
      const chId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
      if (chId) meta = { ...((await stripe.charges.retrieve(chId, reqOpts))?.metadata || {}), ...meta };
    } catch { /* ignore */ }
  }
  const bookingId = meta.bookingId || null;
  const tenantId  = meta.tenantId  || null;
  if (!bookingId || !tenantId) {
    console.warn(`[stripe/webhook] ${event.type} could not resolve booking/tenant — dispute=${dispute.id} account=${eventAccount || "platform"}`);
    return;
  }

  const bookingRef = adminDb.collection("tenants").doc(tenantId).collection("bookings").doc(bookingId);
  const bookingSnap = await bookingRef.get();
  const booking = bookingSnap.exists ? bookingSnap.data() : {};
  const tenant  = (await adminDb.collection("tenants").doc(tenantId).get()).data() || {};
  const bctx    = resolveBookingPaymentContext(booking, tenant);

  const incoming = normalizeDisputeRecord({
    dispute, eventType: event.type, eventAccount, eventCreated: event.created,
    booking: { ...booking, id: bookingId }, tenantId, bookingId, architecture: bctx.architecture,
  });
  if (!incoming.disputeId) return;

  const disputeRef = adminDb.collection("tenants").doc(tenantId).collection("disputes").doc(incoming.disputeId);

  // Apply the update out-of-order safely; capture prevStatus + already-sent keys.
  const applied = await adminDb.runTransaction(async (tx) => {
    const cur = await tx.get(disputeRef);
    const existing = cur.exists ? cur.data() : null;
    if (!shouldApplyDisputeUpdate(existing, incoming)) {
      return { ok: false, prevStatus: existing?.status || null };
    }
    tx.set(disputeRef, {
      ...(existing || {}),
      ...incoming,
      prevStatus: existing?.status || null,
      updatedAt: new Date(),
      notifiedKeys: Array.isArray(existing?.notifiedKeys) ? existing.notifiedKeys : [],
    }, { merge: true });
    return { ok: true, prevStatus: existing?.status || null };
  }).catch((e) => { console.error(`[stripe/webhook] dispute tx failed:`, e?.message); return { ok: false }; });

  if (!applied.ok) return; // stale / duplicate / out-of-order → nothing more to do

  // Reflect a compact dispute summary on the booking for dashboard visibility.
  await bookingRef.set({
    dispute: {
      disputeId: incoming.disputeId,
      status: incoming.status,
      reason: incoming.reason,
      amountCents: incoming.amountCents,
      evidenceDueBy: incoming.evidenceDueBy,
      architecture: incoming.architecture,
      stripeAccountId: incoming.stripeAccountId,
      open: !isTerminalDisputeStatus(incoming.status),
      updatedAt: new Date(),
    },
    hasOpenDispute: !isTerminalDisputeStatus(incoming.status),
  }, { merge: true }).catch(() => {});

  // Notifications — only on meaningful transitions, claimed once per key.
  const plan = disputeNotificationPlan({
    eventType: event.type, prevStatus: applied.prevStatus, nextStatus: incoming.status, disputeId: incoming.disputeId,
  });
  if (!plan.notifyKey || (!plan.notifyTenant && !plan.notifyAdmin)) return;

  // Claim the notification key transactionally so retries never double-notify.
  const claimed = await adminDb.runTransaction(async (tx) => {
    const cur = await tx.get(disputeRef);
    const keys = Array.isArray(cur.data()?.notifiedKeys) ? cur.data().notifiedKeys : [];
    if (keys.includes(plan.notifyKey)) return false;
    tx.set(disputeRef, { notifiedKeys: [...keys, plan.notifyKey] }, { merge: true });
    return true;
  }).catch(() => false);
  if (!claimed) return;

  const amountStr = `$${(incoming.amountCents / 100).toFixed(2)}`;
  const sideEffects = externalSideEffectsAllowed();

  // Platform admin visibility — always recorded (_criticalAlerts); the email
  // inside sendCriticalAlert is itself side-effect-gated.
  if (plan.notifyAdmin) {
    const { sendCriticalAlert } = await import("@/lib/alerts");
    await sendCriticalAlert({
      type: `dispute_${plan.kind}`,
      tenantId, bookingId, paymentId: incoming.paymentIntentId || incoming.chargeId,
      amountCents: incoming.amountCents,
      expected: { architecture: incoming.architecture, account: incoming.stripeAccountId || "platform" },
      actual: { status: incoming.status, reason: incoming.reason, evidenceDueBy: incoming.evidenceDueBy },
      message: `${plan.summary} Booking ${bookingId} (${incoming.architecture}). ${incoming.evidenceDueBy ? `Respond by ${incoming.evidenceDueBy}. ` : ""}${incoming.architecture === "direct" ? "The tenant manages this dispute from their own Stripe Dashboard." : "This dispute is on the PLATFORM account — respond in the KyoriaOS Stripe Dashboard."}`,
    }).catch(() => {});
  }

  // Tenant notification — best-effort email; suppressed during sandbox testing.
  if (plan.notifyTenant && sideEffects) {
    try {
      const to = tenant.ownerEmail || tenant.email || null;
      const key = process.env.RESEND_API_KEY;
      if (to && key) {
        const bizName = tenant.branding?.businessName || tenant.businessName || "your studio";
        const whereToRespond = incoming.architecture === "direct"
          ? "You can review and respond to this dispute in your own Stripe Dashboard (Payments → Disputes)."
          : "This payment was processed by KyoriaOS on your behalf; our team will coordinate the response. Please reply with any supporting details.";
        const { Resend } = await import("resend");
        await new Resend(key).emails.send({
          from: `KyoriaOS <${process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com"}>`,
          to,
          subject: `Payment dispute on a ${bizName} booking (${amountStr})`,
          html: `<div style="font-family:system-ui,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px">
            <h2 style="margin:0 0 12px">${plan.summary}</h2>
            <p style="font-size:14px;color:#334155">A customer disputed a payment of <b>${amountStr}</b> for booking <b>${bookingId}</b>.</p>
            <table style="font-size:13px;color:#334155;border-collapse:collapse">
              <tr><td style="padding:4px 12px 4px 0">Reason</td><td>${incoming.reason || "—"}</td></tr>
              <tr><td style="padding:4px 12px 4px 0">Current status</td><td>${incoming.status}</td></tr>
              ${incoming.evidenceDueBy ? `<tr><td style="padding:4px 12px 4px 0">Respond by</td><td>${incoming.evidenceDueBy}</td></tr>` : ""}
            </table>
            <p style="font-size:14px;color:#334155;margin-top:16px">${whereToRespond}</p>
            <p style="font-size:12px;color:#94a3b8;margin-top:20px">KyoriaOS does not accept disputes, submit evidence, or move money automatically. No action has been taken on your behalf.</p>
          </div>`,
        }).catch(() => {});
      }
    } catch (e) { console.error("[stripe/webhook] dispute tenant email failed:", e?.message); }
  }
}

export const dynamic     = "force-dynamic";
export const maxDuration = 60;

// Notifications (email/SMS/agent portal) can be slow. We never let them hold the
// webhook response past this bound — Stripe treats a slow/no response as a failed
// delivery and retries, which is exactly the "other errors" we want to avoid. The
// critical Firestore writes are always awaited; only the side-effects are capped.
const NOTIFY_TIMEOUT_MS = 8000;
function withTimeout(promise, ms = NOTIFY_TIMEOUT_MS) {
  return Promise.race([
    Promise.resolve(promise).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// GET — liveness probe. Stripe (and you) can hit this to confirm the endpoint is reachable.
export async function GET() {
  return Response.json({ ok: true, endpoint: "stripe-webhook", ts: new Date().toISOString() });
}

export async function POST(req) {
  const sig     = req.headers.get("stripe-signature");
  const rawBody = await req.text();

  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    console.error("[stripe/webhook] STRIPE_WEBHOOK_SECRET is not set");
    return new Response("Webhook secret not configured", { status: 500 });
  }

  // Verify the signature against the platform endpoint secret first. DIRECT
  // charges fire connected-account events (event.account set); those may be
  // delivered either to this same endpoint (if it listens on connected accounts)
  // or to a dedicated Connect endpoint with its own secret
  // (STRIPE_CONNECT_WEBHOOK_SECRET). We try both so either Stripe Dashboard
  // webhook configuration works. Each secret is tried independently — a payload
  // is only accepted if it verifies against one of our own trusted secrets, so
  // a client can never forge a connected-account event.
  // .trim() each secret: a trailing newline/space pasted into the env var is a
  // common cause of "No signatures found" and must never break verification.
  const secretDefs = [
    { name: "platform", value: String(process.env.STRIPE_WEBHOOK_SECRET || "").trim() },
    { name: "connect",  value: String(process.env.STRIPE_CONNECT_WEBHOOK_SECRET || "").trim() },
  ].filter((s) => s.value);
  let event = null;
  let lastErr = null;
  let matchedSecret = null;
  for (const secret of secretDefs) {
    try {
      event = stripe.webhooks.constructEvent(rawBody, sig, secret.value);
      matchedSecret = secret.name;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!event) {
    // Value-free diagnostic: which secrets are configured, their lengths, and a
    // NON-reversible fingerprint (sha256 prefix) so a wrong/duplicated secret is
    // identifiable from logs without ever exposing the secret itself.
    let fp;
    try {
      const { createHash } = await import("node:crypto");
      fp = (v) => (v ? createHash("sha256").update(v).digest("hex").slice(0, 8) : null);
    } catch { fp = () => null; }
    console.error(
      "[stripe/webhook] Signature verification failed:", lastErr?.message,
      "| secrets tried:", secretDefs.map((s) => `${s.name}(len=${s.value.length},fp=${fp(s.value)})`).join(",") || "NONE",
      "| livemode(sig present)=", !!sig
    );
    return new Response(`Webhook Error: ${lastErr?.message || "signature verification failed"}`, { status: 400 });
  }
  if (matchedSecret === "connect") {
    console.log(`[stripe/webhook] verified via CONNECT secret — event=${event.type} account=${event.account || "?"}`);
  }

  // ── Idempotency ledger keyed on Stripe's immutable event.id ────────────────
  // Atomically reserve the event so duplicate / simultaneous / replayed
  // deliveries never process twice, while still allowing a controlled retry
  // after a failed attempt. No secrets or payloads are stored.
  const eventRef = adminDb.collection("_stripeEvents").doc(event.id);
  const STALE_MS = 5 * 60 * 1000; // a "processing" lock older than this is retryable
  try {
    const proceed = await adminDb.runTransaction(async (tx) => {
      const doc = await tx.get(eventRef);
      const now = new Date();
      if (doc.exists) {
        const d = doc.data();
        if (d.status === "completed") return false; // already handled — skip
        if (d.status === "processing" && d.lastAttemptAt?.toMillis && (now.getTime() - d.lastAttemptAt.toMillis()) < STALE_MS) {
          return false; // another instance is actively handling it
        }
        tx.update(eventRef, { status: "processing", attempts: (d.attempts || 0) + 1, lastAttemptAt: now });
        return true;
      }
      tx.set(eventRef, {
        type: event.type,
        account: event.account || null,   // Connect account context (destination charges = platform → null)
        livemode: !!event.livemode,
        status: "processing",
        attempts: 1,
        firstSeenAt: now,
        lastAttemptAt: now,
        completedAt: null,
        error: null,
      });
      return true;
    });
    if (!proceed) return new Response("OK (duplicate)", { status: 200 });
  } catch (e) {
    // If the ledger itself fails, don't drop the event — let Stripe retry.
    console.error("[stripe/webhook] event ledger error:", e?.message);
    return new Response("ledger error", { status: 500 });
  }

  try {
    switch (event.type) {

      case "payment_intent.succeeded": {
        const pi = event.data.object;
        const { bookingId, type, tenantId } = pi.metadata;
        if (!bookingId || !tenantId) {
          console.warn(`[stripe/webhook] payment_intent.succeeded missing metadata — pi=${pi.id} bookingId=${bookingId} tenantId=${tenantId}`);
          break;
        }

        const bookingRef = adminDb
          .collection("tenants").doc(tenantId)
          .collection("bookings").doc(bookingId);

        const bookingDoc = await bookingRef.get();
        if (!bookingDoc.exists) break;
        const booking = bookingDoc.data();

        // TENANT CLIENT PAYMENT ROUTING VERIFICATION — a succeeded payment that
        // doesn't route exactly as the booking's architecture requires must never
        // mark work paid, unlock media, or reduce a balance.
        //   • LEGACY booking → destination charge on the platform: require a
        //     verified transfer destination matching the tenant's Connect account.
        //   • DIRECT booking → charge ON the connected account (event.account):
        //     require NO transfer destination and the event account to match the
        //     booking's direct account.
        // The event's account family must also match the booking's architecture
        // (a direct event must not finalize a legacy booking, or vice-versa).
        const eventAccount = event.account || null;
        let directChargeAccount = null;
        if (["deposit", "full", "balance"].includes(type)) {
          const routingTenant = await adminDb.collection("tenants").doc(tenantId).get();
          const tenantData     = routingTenant.data() || {};
          const { verifyPiRouting, verifyDirectChargeRouting } = await import("@/lib/connect");
          const { resolveBookingPaymentContext, webhookMatchesBookingArchitecture } = await import("@/lib/paymentArchitecture");
          const bctx = resolveBookingPaymentContext(booking, tenantData);
          const archMatch = webhookMatchesBookingArchitecture({ eventAccount, booking, tenant: tenantData });

          let routing;
          if (bctx.architecture === "direct") {
            directChargeAccount = bctx.connectedAccountId || eventAccount || null;
            // Fee was asserted at creation; at webhook time we confirm it is a true
            // direct charge (no destination) on the expected account.
            routing = verifyDirectChargeRouting(pi, {
              expectedAccount: bctx.connectedAccountId,
              expectedFeeCents: null,
              chargedAccount: eventAccount,
            });
          } else {
            routing = verifyPiRouting(pi, tenantData.stripeConnectAccountId || null);
          }

          if (!archMatch || !routing.ok) {
            const mismatches = [
              ...(archMatch ? [] : [`event account ${eventAccount || "platform"} does not match booking architecture ${bctx.architecture}`]),
              ...(routing?.mismatches || []),
            ];
            const { sendCriticalAlert } = await import("@/lib/alerts");
            await sendCriticalAlert({
              type: bctx.architecture === "direct" ? "direct_payment_routing_mismatch" : (routing.destination ? "payment_destination_mismatch" : "platform_only_payment"),
              tenantId, bookingId, paymentId: pi.id,
              expected: { architecture: bctx.architecture, account: bctx.connectedAccountId || tenantData.stripeConnectAccountId || null },
              actual:   { eventAccount, destination: pi.transfer_data?.destination ?? null, feeCents: pi.application_fee_amount ?? null },
              amountCents: pi.amount_received ?? pi.amount ?? 0,
              message: `payment_intent.succeeded blocked from finalizing: ${mismatches.join("; ")}`,
            });
            // Operational record only — NOT a completed customer payment.
            logPaymentActivity(tenantId, bookingId, {
              paymentType: "blocked",
              status:      "routing_failed",
              grossCents:  pi.amount_received ?? pi.amount ?? 0,
              piId:        pi.id,
              source:      "stripe webhook (routing verification)",
              idKey:       `routingfail_${pi.id}`,
            });
            break;
          }
        }

        if (type === "deposit") {
          // Use a transaction so concurrent Stripe retries don't double-notify
          let shouldNotify = false;
          let depositShortfall = null;
          let depositUnlockGalleryId = null;
          const depCapturedCents = pi.amount_received ?? pi.amount ?? 0;
          await adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(bookingRef);
            if (!snap.exists) return;
            const data = snap.data();
            // Idempotent on the exact capture + the stage flag (legacy bookings).
            if ((data.settledPaymentIntentIds || []).includes(pi.id)) return;
            if (data.depositPaid) return;
            // Authoritative: reconcile against what Stripe actually captured, not
            // the doc's expected deposit (which may have been edited after the
            // payment link was issued).
            // Exclude any tip so it never counts toward covering the service.
            const depServiceCaptured = serviceCapturedCents(pi, data, "deposit", depCapturedCents);
            const r = reconcilePayment({
              type: "deposit",
              capturedCents: depServiceCaptured,
              expectedOwedCents: Math.round((data.depositAmount || 0) * 100),
              totalCents: Math.round((data.totalPrice || 0) * 100),
            });
            tx.update(bookingRef, {
              ...r.updates,
              stripeDepositIntentId: pi.id,
              settledPaymentIntentIds: FieldValue.arrayUnion(pi.id),
            });
            shouldNotify = true;
            if (!r.covered) depositShortfall = { expected: Math.round((data.depositAmount || 0) * 100), captured: r.capturedCents };
            if (r.unlockGallery) depositUnlockGalleryId = data.galleryId || null;
          });
          if (depositUnlockGalleryId) {
            await adminDb.collection("tenants").doc(tenantId).collection("galleries").doc(depositUnlockGalleryId)
              .update({ unlocked: true, unlockedAt: new Date() }).catch(() => {});
          }
          if (depositShortfall) {
            await alertPaymentShortfall({ tenantId, bookingId, pi, type: "deposit", expectedCents: depositShortfall.expected, capturedCents: depositShortfall.captured });
          }
          logPiActivity(tenantId, bookingId, booking, pi, "deposit", { connectedAccountId: directChargeAccount });
          if (shouldNotify) {
            console.log(`[stripe/webhook] deposit payment_intent.succeeded — notifying bookingId=${bookingId}`);
            try {
              const tenant = await getTenantById(tenantId);
              if (tenant) {
                // Claim-guarded + normalized booking-created bundle (client +
                // owner email, agent-portal email, SMS). Shared across all paid
                // paths so a failed send here is retryable by verify-payment /
                // verify-session instead of being silently suppressed (Q6/Q7).
                await withTimeout(deliverBookingCreated({
                  tenantId, bookingRef,
                  booking: { ...booking, depositPaid: true },
                  logPrefix: "stripe/webhook", tenant,
                }));
                // In-app dashboard bell notification for the owner/team.
                notifyTenant(tenantId, {
                  type: "booking",
                  title: "New booking",
                  body: `${booking.clientName || "A client"} — ${booking.fullAddress || booking.address || "new property"}`,
                  link: `/dashboard/bookings/${bookingId}`,
                }).catch(() => {});
                import("@/lib/notifyTeam").then((m) => m.notifyTeamOfNewBooking(tenantId, { ...booking, depositPaid: true }, tenant)).catch(() => {});
                try {
                  const { dispatchZapier, bookingWebhookData } = await import("@/lib/zapier");
                  await dispatchZapier(tenant, "booking.paid", bookingWebhookData({ ...booking, depositPaid: true, status: "requested" }));
                } catch {}
              }
            } catch (e) { console.error("[stripe/webhook] deposit notification FAILED:", e?.message || e); }
            await sendReceiptBestEffort({
              tenantId,
              booking: { ...booking, id: bookingId, depositPaid: true },
              type: "deposit",
              amountPaidCents: pi.amount_received ?? pi.amount ?? 0,
              chargeOrPiId: typeof pi.latest_charge === "string" ? pi.latest_charge : pi.id,
              dedupKey: `receipt_deposit_${pi.id}`,
            });
          }
        }

        // Full payment at booking time — unlock gallery immediately if it exists
        if (type === "full") {
          let shouldNotify = false;
          let fullCovered  = false;
          let galleryId    = null;
          let fullShortfall = null;
          const fullCapturedCents = pi.amount_received ?? pi.amount ?? 0;
          await adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(bookingRef);
            if (!snap.exists) return;
            const data = snap.data();
            if ((data.settledPaymentIntentIds || []).includes(pi.id)) return;
            if (data.paidInFull) return;
            // A "full" payment only completes the booking + unlocks the gallery
            // when the captured amount actually covers the total. If a stale
            // link captured less (total edited up after issue), record the real
            // amount, keep the remainder owed, and DO NOT unlock.
            // Exclude any tip so it never counts toward covering the service.
            const fullServiceCaptured = serviceCapturedCents(pi, data, "full", fullCapturedCents);
            const r = reconcilePayment({
              type: "full",
              capturedCents: fullServiceCaptured,
              expectedOwedCents: Math.round((data.totalPrice || 0) * 100),
              totalCents: Math.round((data.totalPrice || 0) * 100),
            });
            tx.update(bookingRef, {
              ...r.updates,
              stripeDepositIntentId: pi.id,
              settledPaymentIntentIds: FieldValue.arrayUnion(pi.id),
            });
            shouldNotify = true;
            fullCovered = r.covered;
            if (r.unlockGallery) galleryId = data.galleryId || null;
            if (!r.covered) fullShortfall = { expected: Math.round((data.totalPrice || 0) * 100), captured: r.capturedCents };
          });
          if (fullShortfall) {
            await alertPaymentShortfall({ tenantId, bookingId, pi, type: "full", expectedCents: fullShortfall.expected, capturedCents: fullShortfall.captured });
          }
          if (galleryId) {
            await adminDb
              .collection("tenants").doc(tenantId)
              .collection("galleries").doc(galleryId)
              .update({ unlocked: true, unlockedAt: new Date() });
          }
          logPiActivity(tenantId, bookingId, booking, pi, "full", { connectedAccountId: directChargeAccount });
          if (shouldNotify) {
            console.log(`[stripe/webhook] full payment_intent.succeeded — notifying bookingId=${bookingId} covered=${fullCovered}`);
            try {
              const tenant = await getTenantById(tenantId);
              if (tenant) {
                // The booking exists and a payment landed, so the booking-created
                // bundle still fires — but paidInFull reflects what was actually
                // captured, never a stale "full" assumption.
                await withTimeout(deliverBookingCreated({
                  tenantId, bookingRef,
                  booking: { ...booking, depositPaid: true, paidInFull: fullCovered },
                  logPrefix: "stripe/webhook", tenant,
                }));
                // In-app dashboard bell notification for the owner/team.
                notifyTenant(tenantId, {
                  type: "booking",
                  title: "New booking",
                  body: `${booking.clientName || "A client"} — ${booking.fullAddress || booking.address || "new property"}`,
                  link: `/dashboard/bookings/${bookingId}`,
                }).catch(() => {});
                import("@/lib/notifyTeam").then((m) => m.notifyTeamOfNewBooking(tenantId, { ...booking, depositPaid: true }, tenant)).catch(() => {});
              }
            } catch (e) { console.error("[stripe/webhook] full payment notification FAILED:", e?.message || e); }
            // Receipt reflects the amount actually captured; only claim fully
            // paid when the capture covered the total.
            await sendReceiptBestEffort({
              tenantId,
              booking: fullCovered
                ? { ...booking, id: bookingId, depositPaid: true, paidInFull: true, remainingBalance: 0 }
                : { ...booking, id: bookingId, depositPaid: true },
              type: "full",
              amountPaidCents: fullCapturedCents,
              chargeOrPiId: typeof pi.latest_charge === "string" ? pi.latest_charge : pi.id,
              dedupKey: `receipt_full_${pi.id}`,
            });
          }
        }

        if (type === "balance") {
          let balanceShouldNotify = false;
          let balanceCovered      = false;
          let balanceGalleryId    = null;
          let balanceShortfall = null;
          const balCapturedCents = pi.amount_received ?? pi.amount ?? 0;
          await adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(bookingRef);
            if (!snap.exists) return;
            const data = snap.data();
            if ((data.settledPaymentIntentIds || []).includes(pi.id)) return;
            if (data.balancePaid) return;
            // A balance payment completes the booking + unlocks the gallery only
            // when it actually clears the outstanding balance. A partial payment
            // reduces what is owed but keeps the booking open and locked.
            const expectedCents = Math.round((data.remainingBalance || 0) * 100);
            // Exclude any tip added at balance time (PI metadata tipCents) so the
            // tip never counts toward clearing the outstanding balance.
            const balServiceCaptured = serviceCapturedCents(pi, data, "balance", balCapturedCents);
            const r = reconcilePayment({
              type: "balance",
              capturedCents: balServiceCaptured,
              expectedOwedCents: expectedCents,
              totalCents: Math.round((data.totalPrice || 0) * 100),
              currentRemainingCents: expectedCents,
            });
            tx.update(bookingRef, {
              ...r.updates,
              stripeBalanceIntentId: pi.id,
              settledPaymentIntentIds: FieldValue.arrayUnion(pi.id),
            });
            balanceShouldNotify = true;
            balanceCovered = r.covered;
            if (r.unlockGallery) balanceGalleryId = data.galleryId || null;
            if (!r.covered) balanceShortfall = { expected: expectedCents, captured: r.capturedCents };
          });
          if (balanceShortfall) {
            await alertPaymentShortfall({ tenantId, bookingId, pi, type: "balance", expectedCents: balanceShortfall.expected, capturedCents: balanceShortfall.captured });
          }
          if (balanceGalleryId) {
            await adminDb
              .collection("tenants").doc(tenantId)
              .collection("galleries").doc(balanceGalleryId)
              .update({ unlocked: true, unlockedAt: new Date() });
          }
          logPiActivity(tenantId, bookingId, booking, pi, "balance", { connectedAccountId: directChargeAccount });
          if (balanceShouldNotify) {
            // Receipt reflects what was actually captured, so send it whenever a
            // new balance payment settles. Only claim the booking fully paid, and
            // only fire the "confirmed" SMS, when the balance was truly cleared.
            await sendReceiptBestEffort({
              tenantId,
              booking: balanceCovered
                ? { ...booking, id: bookingId, balancePaid: true, paidInFull: true, remainingBalance: 0 }
                : { ...booking, id: bookingId },
              type: "balance",
              amountPaidCents: balCapturedCents,
              chargeOrPiId: typeof pi.latest_charge === "string" ? pi.latest_charge : pi.id,
              dedupKey: `receipt_balance_${pi.id}`,
            });
            if (balanceCovered) {
              console.log(`[stripe/webhook] balance payment_intent.succeeded — bookingId=${bookingId}`);
              try {
                const tenant = await getTenantById(tenantId);
                if (tenant) {
                  sendBookingConfirmedSms({ booking: { ...booking, balancePaid: true }, tenant })
                    .catch((e) => console.error("[stripe/webhook] balance SMS FAILED:", e?.message || e));
                }
              } catch (e) { console.error("[stripe/webhook] balance notification FAILED:", e?.message || e); }
            } else {
              console.log(`[stripe/webhook] balance UNDERPAID — bookingId=${bookingId} captured=${balCapturedCents}`);
            }
          }
        }
        break;
      }

      case "checkout.session.completed": {
        const session = event.data.object;
        const { bookingId, tenantId, type, pack, plan } = session.metadata || {};

        // Subscription checkout — write to Firestore immediately as a backup to
        // customer.subscription.created (which may fire late or be missed if webhook
        // is misconfigured). This dual-write ensures the tenant is unblocked right away.
        if (session.mode === "subscription" && session.subscription && tenantId) {
          await adminDb.collection("tenants").doc(tenantId).update({
            stripeSubscriptionId: session.subscription,
            subscriptionStatus:   "active",
            subscriptionPlan:     plan || "solo",
          });
          console.log(`[stripe/webhook] subscription checkout completed — tenant=${tenantId} plan=${plan || "solo"}`);
          break;
        }

        if (!tenantId) {
          console.warn(`[stripe/webhook] checkout.session.completed missing tenantId — session=${session.id}`);
          break;
        }

        // One-time listing credit top-up
        if (type === "topup" && pack) {
          const TOPUP_CREDITS = { pack25: 25, pack50: 50, pack100: 100 };
          const credits = TOPUP_CREDITS[pack] || 0;
          if (credits > 0) {
            await adminDb.collection("tenants").doc(tenantId).update({
              addonListings: FieldValue.increment(credits),
            });
          }
          break;
        }

        // Tenant bought a custom domain for a property website (Aryeo model).
        // Payment funded the PLATFORM account; now register the domain through
        // our Vercel account and attach it to the project. Idempotent; refunds
        // and alerts the owner if registration fails.
        if (type === "domainPurchase") {
          const { listingId, domain } = session.metadata || {};
          const orderRef = adminDb
            .collection("tenants").doc(tenantId)
            .collection("domainOrders").doc(session.id);
          const orderSnap = await orderRef.get();
          if (!orderSnap.exists) {
            console.warn(`[stripe/webhook] domainPurchase has no order doc — session=${session.id}`);
            break;
          }
          const order = orderSnap.data();
          if (order.status === "completed") {
            console.log(`[stripe/webhook] domainPurchase already completed — ${order.domain}`);
            break;
          }
          try {
            const { buyDomain, addDomainToProject } = await import("@/lib/vercelDomains");
            // expectedPrice must be the raw domain cost we pay Vercel — NOT the
            // retail total the tenant was charged.
            await buyDomain({
              domain: order.domain,
              years: order.years || 1,
              expectedPrice: order.domainCostUsd ?? order.priceUsd,
              contact: order.contact,
            });
            await addDomainToProject(order.domain);

            const now = new Date();
            const expires = new Date(now);
            expires.setFullYear(expires.getFullYear() + (order.years || 1));
            const lid = order.listingId || listingId || null;

            // Multi-domain: one doc per domain in a top-level collection, so a
            // tenant can own many (one per listing) without clobbering.
            await adminDb.collection("customDomains").doc(order.domain).set({
              domain:          order.domain,
              tenantId,
              listingId:       lid,
              defaultBookingId: lid,
              verified:        false, // flips true automatically once Vercel serves it
              source:          "vercel-registrar",
              purchasedAt:     now.toISOString(),
              expiresAt:       expires.toISOString(),
              autoRenew:       false,
              domainCostUsd:   order.domainCostUsd ?? order.priceUsd ?? null,
              retailUsd:       order.retailUsd ?? null,
              stripeSessionId: session.id,
            });
            // Lightweight flag for the Settings "integrations connected" count.
            await adminDb.collection("tenants").doc(tenantId).update({
              hasCustomDomain: true,
            });
            await orderRef.update({ status: "completed", completedAt: now.toISOString() });
            console.log(`[stripe/webhook] domain registered + attached — ${order.domain} (tenant=${tenantId})`);
          } catch (err) {
            console.error(`[stripe/webhook] domainPurchase FAILED for ${order.domain}:`, err?.message || err);
            await orderRef.update({
              status:   "failed",
              error:    String(err?.message || err).slice(0, 500),
              failedAt: new Date().toISOString(),
            });
            // We couldn't deliver the domain — refund the payment.
            try {
              if (session.payment_intent) {
                await stripe.refunds.create({ payment_intent: session.payment_intent });
                await orderRef.update({ refunded: true });
              }
            } catch (refundErr) {
              console.error(`[stripe/webhook] domain refund failed — session=${session.id}:`, refundErr?.message || refundErr);
            }
            try {
              const { sendCriticalAlert } = await import("@/lib/alerts");
              await sendCriticalAlert({
                type: "domain_purchase_failed",
                tenantId,
                message: `Domain registration failed for ${order.domain}: ${err?.message || err}. The Stripe payment has been refunded (verify in dashboard).`,
              });
            } catch {}
          }
          break;
        }

        if (!bookingId) {
          console.warn(`[stripe/webhook] checkout.session.completed missing bookingId — session=${session.id} type=${type}`);
          break;
        }

        const bookingRef = adminDb
          .collection("tenants").doc(tenantId)
          .collection("bookings").doc(bookingId);

        const bookingDoc = await bookingRef.get();
        if (!bookingDoc.exists) break;
        const booking = bookingDoc.data();

        // Routing verification for checkout payments (deposit/balance links) —
        // retrieve the PI once (on the connected account for a DIRECT session,
        // where event.account is set) and block finalization on any mismatch.
        const sessionEventAccount = event.account || null;
        let sessionPi = null;
        let checkoutDirectAccount = null;
        if (["deposit", "balance"].includes(type)) {
          try {
            if (session.payment_intent) {
              sessionPi = sessionEventAccount
                ? await stripe.paymentIntents.retrieve(session.payment_intent, { stripeAccount: sessionEventAccount })
                : await stripe.paymentIntents.retrieve(session.payment_intent);
            }
          } catch {}
          const routingTenant = await adminDb.collection("tenants").doc(tenantId).get();
          const tenantData     = routingTenant.data() || {};
          const { verifyPiRouting, verifyDirectChargeRouting } = await import("@/lib/connect");
          const { resolveBookingPaymentContext, webhookMatchesBookingArchitecture } = await import("@/lib/paymentArchitecture");
          const bctx = resolveBookingPaymentContext(booking, tenantData);
          const archMatch = webhookMatchesBookingArchitecture({ eventAccount: sessionEventAccount, booking, tenant: tenantData });

          let routing;
          if (bctx.architecture === "direct") {
            checkoutDirectAccount = bctx.connectedAccountId || sessionEventAccount || null;
            routing = verifyDirectChargeRouting(sessionPi, {
              expectedAccount: bctx.connectedAccountId,
              expectedFeeCents: null,
              chargedAccount: sessionEventAccount,
            });
          } else {
            routing = verifyPiRouting(sessionPi, tenantData.stripeConnectAccountId || null);
          }

          if (!archMatch || !routing.ok) {
            const mismatches = [
              ...(archMatch ? [] : [`event account ${sessionEventAccount || "platform"} does not match booking architecture ${bctx.architecture}`]),
              ...(routing?.mismatches || []),
            ];
            const { sendCriticalAlert } = await import("@/lib/alerts");
            await sendCriticalAlert({
              type: bctx.architecture === "direct" ? "direct_payment_routing_mismatch" : (routing.destination ? "payment_destination_mismatch" : "platform_only_payment"),
              tenantId, bookingId, paymentId: sessionPi?.id || session.id,
              expected: { architecture: bctx.architecture, account: bctx.connectedAccountId || tenantData.stripeConnectAccountId || null },
              actual:   { eventAccount: sessionEventAccount, destination: sessionPi?.transfer_data?.destination ?? null, feeCents: sessionPi?.application_fee_amount ?? null },
              amountCents: session.amount_total ?? 0,
              message: `checkout.session.completed blocked from finalizing: ${mismatches.join("; ")}`,
            });
            logPaymentActivity(tenantId, bookingId, {
              paymentType: "blocked",
              status:      "routing_failed",
              grossCents:  session.amount_total ?? 0,
              piId:        sessionPi?.id || null,
              sessionId:   session.id,
              source:      "stripe webhook (routing verification)",
              idKey:       `routingfail_${sessionPi?.id || session.id}`,
            });
            break;
          }
        }

        if (type === "deposit") {
          let shouldNotify = false;
          let coShortfall = null;
          let coUnlockGalleryId = null;
          const coSettleId = sessionPi?.id || (typeof session.payment_intent === "string" ? session.payment_intent : session.id);
          const coCapturedCents = session.amount_total ?? sessionPi?.amount_received ?? 0;
          await adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(bookingRef);
            if (!snap.exists) return;
            const data = snap.data();
            if ((data.settledPaymentIntentIds || []).includes(coSettleId)) return;
            if (data.depositPaid) return;
            // Exclude any tip so it never counts toward covering the service.
            const coServiceCaptured = serviceCapturedCents(sessionPi, data, "deposit", coCapturedCents);
            const r = reconcilePayment({
              type: "deposit",
              capturedCents: coServiceCaptured,
              expectedOwedCents: Math.round((data.depositAmount || 0) * 100),
              totalCents: Math.round((data.totalPrice || 0) * 100),
            });
            tx.update(bookingRef, {
              ...r.updates,
              stripeDepositSessionId: session.id,
              settledPaymentIntentIds: FieldValue.arrayUnion(coSettleId),
            });
            shouldNotify = true;
            if (!r.covered) coShortfall = { expected: Math.round((data.depositAmount || 0) * 100), captured: r.capturedCents };
            if (r.unlockGallery) coUnlockGalleryId = data.galleryId || null;
          });
          if (coUnlockGalleryId) {
            await adminDb.collection("tenants").doc(tenantId).collection("galleries").doc(coUnlockGalleryId)
              .update({ unlocked: true, unlockedAt: new Date() }).catch(() => {});
          }
          if (coShortfall) {
            await alertPaymentShortfall({ tenantId, bookingId, pi: sessionPi || { id: coSettleId }, type: "deposit", expectedCents: coShortfall.expected, capturedCents: coShortfall.captured });
          }
          if (sessionPi) logPiActivity(tenantId, bookingId, booking, sessionPi, "deposit", { sessionId: session.id, source: "stripe webhook (checkout)", connectedAccountId: checkoutDirectAccount });
          if (shouldNotify) {
            console.log(`[stripe/webhook] checkout deposit confirmed — bookingId=${bookingId}`);
            try {
              const tenant = await getTenantById(tenantId);
              if (tenant) {
                // Claim-guarded + normalized booking-created bundle (see above).
                await withTimeout(deliverBookingCreated({
                  tenantId, bookingRef,
                  booking: { ...booking, depositPaid: true },
                  logPrefix: "stripe/webhook", tenant,
                }));
              }
            } catch (e) { console.error("[stripe/webhook] deposit notification FAILED:", e); }
            await sendReceiptBestEffort({
              tenantId,
              booking: { ...booking, id: bookingId, depositPaid: true },
              type: "deposit",
              amountPaidCents: session.amount_total ?? sessionPi?.amount_received ?? 0,
              chargeOrPiId: (typeof sessionPi?.latest_charge === "string" ? sessionPi.latest_charge : null) || sessionPi?.id || session.payment_intent || session.id,
              dedupKey: `receipt_deposit_${sessionPi?.id || session.payment_intent || session.id}`,
            });
          }
          break;
        }

        if (type === "balance") {
          let shouldNotify = false;
          let coBalCovered = false;
          let galleryId = null;
          let coBalShortfall = null;
          const coBalSettleId = sessionPi?.id || (typeof session.payment_intent === "string" ? session.payment_intent : session.id);
          const coBalCapturedCents = session.amount_total ?? sessionPi?.amount_received ?? 0;
          await adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(bookingRef);
            if (!snap.exists) return;
            const data = snap.data();
            if ((data.settledPaymentIntentIds || []).includes(coBalSettleId)) return;
            if (data.balancePaid) return;
            const expectedCents = Math.round((data.remainingBalance || 0) * 100);
            // Exclude any tip added at balance time so it never counts toward
            // clearing the outstanding balance.
            const coBalServiceCaptured = serviceCapturedCents(sessionPi, data, "balance", coBalCapturedCents);
            const r = reconcilePayment({
              type: "balance",
              capturedCents: coBalServiceCaptured,
              expectedOwedCents: expectedCents,
              totalCents: Math.round((data.totalPrice || 0) * 100),
              currentRemainingCents: expectedCents,
            });
            tx.update(bookingRef, {
              ...r.updates,
              stripeBalanceSessionId: session.id,
              settledPaymentIntentIds: FieldValue.arrayUnion(coBalSettleId),
            });
            shouldNotify = true;
            coBalCovered = r.covered;
            if (r.unlockGallery) galleryId = data.galleryId || null;
            if (!r.covered) coBalShortfall = { expected: expectedCents, captured: r.capturedCents };
          });
          if (coBalShortfall) {
            await alertPaymentShortfall({ tenantId, bookingId, pi: sessionPi || { id: coBalSettleId }, type: "balance", expectedCents: coBalShortfall.expected, capturedCents: coBalShortfall.captured });
          }
          if (galleryId) {
            await adminDb
              .collection("tenants").doc(tenantId)
              .collection("galleries").doc(galleryId)
              .update({ unlocked: true, unlockedAt: new Date() });
          }
          if (sessionPi) logPiActivity(tenantId, bookingId, booking, sessionPi, "balance", { sessionId: session.id, source: "stripe webhook (checkout)", connectedAccountId: checkoutDirectAccount });
          if (shouldNotify) {
            console.log(`[stripe/webhook] checkout balance confirmed — bookingId=${bookingId} covered=${coBalCovered}`);
            // Receipt reflects the amount actually captured; only claim fully
            // paid when the capture cleared the outstanding balance.
            await sendReceiptBestEffort({
              tenantId,
              booking: coBalCovered
                ? { ...booking, id: bookingId, balancePaid: true, paidInFull: true, remainingBalance: 0 }
                : { ...booking, id: bookingId },
              type: "balance",
              amountPaidCents: coBalCapturedCents,
              chargeOrPiId: (typeof sessionPi?.latest_charge === "string" ? sessionPi.latest_charge : null) || sessionPi?.id || session.payment_intent || session.id,
              dedupKey: `receipt_balance_${sessionPi?.id || session.payment_intent || session.id}`,
            });
          }
          break;
        }

        console.warn(`[stripe/webhook] checkout.session.completed unhandled type="${type}" session=${session.id}`);
        break;
      }

      // Hosted checkout expired before the client paid. Record it for the
      // activity trail only — NEVER cancel the booking, alter balances, or touch a
      // booking that is already paid. Tenant-isolated via session metadata;
      // idempotent via the stored session id (+ the global event ledger).
      case "checkout.session.expired": {
        const session = event.data.object;
        const { bookingId, tenantId } = session.metadata || {};
        if (!tenantId || !bookingId) {
          console.warn(`[stripe/webhook] checkout.session.expired missing metadata — session=${session.id}`);
          break;
        }
        const expRef = adminDb
          .collection("tenants").doc(tenantId)
          .collection("bookings").doc(bookingId);
        const expSnap = await expRef.get();
        if (!expSnap.exists) break;
        const expBooking = expSnap.data();
        if (expBooking.lastCheckoutExpiredId !== session.id) {
          await expRef.update({ lastCheckoutExpiredAt: new Date(), lastCheckoutExpiredId: session.id }).catch(() => {});
          logPaymentActivity(tenantId, bookingId, {
            paymentType: "checkout_expired",
            status:      "expired",
            payerName:   expBooking.clientName  || null,
            payerEmail:  expBooking.clientEmail || null,
            grossCents:  session.amount_total ?? 0,
            currency:    session.currency || "usd",
            source:      "stripe webhook (checkout expired)",
            idKey:       `expired_${session.id}`,
            address:     expBooking.fullAddress || expBooking.address || null,
          });
        }
        break;
      }

      case "payment_intent.payment_failed": {
        const pi = event.data.object;
        const { bookingId, tenantId } = pi.metadata;
        if (!bookingId || !tenantId) {
          console.warn(`[stripe/webhook] payment_intent.payment_failed missing metadata — pi=${pi.id} bookingId=${bookingId} tenantId=${tenantId}`);
          break;
        }
        const failedRef = adminDb
          .collection("tenants").doc(tenantId)
          .collection("bookings").doc(bookingId);
        await failedRef.update({ status: "payment_failed" });
        const failedBooking = (await failedRef.get()).data() || null;
        logPiActivity(tenantId, bookingId, failedBooking, pi, "failed");
        break;
      }

      // A PaymentIntent was canceled (never captured funds). Record it for the
      // activity trail only — never reverse money, change balances, or downgrade a
      // booking that already has a succeeded payment. Tenant-isolated via PI
      // metadata; idempotent via the stored intent id (+ the global event ledger).
      case "payment_intent.canceled": {
        const pi = event.data.object;
        const { bookingId, tenantId } = pi.metadata || {};
        if (!bookingId || !tenantId) {
          console.warn(`[stripe/webhook] payment_intent.canceled missing metadata — pi=${pi.id}`);
          break;
        }
        const canceledRef = adminDb
          .collection("tenants").doc(tenantId)
          .collection("bookings").doc(bookingId);
        const canceledSnap = await canceledRef.get();
        if (!canceledSnap.exists) break;
        const canceledBooking = canceledSnap.data();
        if (canceledBooking.lastPaymentCanceledIntentId !== pi.id) {
          await canceledRef.update({ lastPaymentCanceledAt: new Date(), lastPaymentCanceledIntentId: pi.id }).catch(() => {});
          logPiActivity(tenantId, bookingId, canceledBooking, pi, "canceled");
        }
        break;
      }

      // Refund issued (full or partial) — record it on the listing's activity.
      // amount_refunded is cumulative, and the entry key is the charge id, so
      // partial refunds update one entry with the running total.
      case "charge.refunded": {
        const charge = event.data.object;
        const { bookingId, tenantId } = charge.metadata || {};
        if (!bookingId || !tenantId) {
          console.warn(`[stripe/webhook] charge.refunded missing metadata — charge=${charge.id}`);
          break;
        }
        const refundBookingRef = adminDb
          .collection("tenants").doc(tenantId)
          .collection("bookings").doc(bookingId);
        const refundBookingDoc = await refundBookingRef.get();
        if (!refundBookingDoc.exists) break;
        const refundBooking = refundBookingDoc.data();
        const refundedCents = charge.amount_refunded || 0;
        await refundBookingRef.update({
          refundedAmount: refundedCents / 100,
          lastRefundAt:   new Date(),
        }).catch(() => {});
        logPaymentActivity(tenantId, bookingId, {
          paymentType: "refund",
          status:      "refunded",
          payerName:   refundBooking.clientName  || null,
          payerEmail:  refundBooking.clientEmail || null,
          grossCents:  refundedCents,
          currency:    charge.currency || "usd",
          piId:        typeof charge.payment_intent === "string" ? charge.payment_intent : null,
          chargeId:    charge.id,
          // Legacy refunds settle against the platform/destination; DIRECT refunds
          // settle on the connected account (event.account) where the charge lives.
          connectedAccountId: charge.transfer_data?.destination || event.account || null,
          source:      "stripe webhook (refund)",
          address:     refundBooking.fullAddress || refundBooking.address || null,
        });
        await sendReceiptBestEffort({
          tenantId,
          booking: { ...refundBooking, id: bookingId },
          type: "refund",
          amountPaidCents: refundedCents,
          chargeOrPiId: charge.id,
          // Refund receipts are keyed on the cumulative refunded amount so that a
          // later partial refund on the same charge sends a fresh receipt.
          dedupKey: `receipt_refund_${charge.id}_${refundedCents}`,
        });
        break;
      }

      // Referral reward — fires on subscription payments.
      // We listen to BOTH the first invoice (subscription_create) AND renewals
      // (subscription_cycle). The reward has a 48h minimum-age guard to deter
      // trial-and-cancel abuse; since customers usually pay at signup, the first
      // invoice is always <48h old and the reward is DEFERRED. Without listening
      // to subscription_cycle, that deferred reward would never retry and the
      // $20 credit would never apply. triggerReferralReward is idempotent
      // (dedupes on paymentIntentId and only processes "pending" referrals), so
      // listening to renewals can't double-reward.
      case "invoice.payment_succeeded": {
        const invoice = event.data.object;
        if (!["subscription_create", "subscription_cycle"].includes(invoice.billing_reason)) break;
        if (!invoice.customer) break;
        try {
          const tenant = await getTenantByStripeCustomerId(invoice.customer);
          if (tenant?.referredBy) {
            await triggerReferralReward(tenant.id, invoice.payment_intent || invoice.id);
          }
          // Flush any pending referral credit now that this tenant has a customer.
          if (tenant?.id && (tenant.pendingReferralCredits || 0) > 0) {
            await applyPendingReferralCredits(tenant.id, invoice.customer);
          }
        } catch (err) {
          console.error("Referral reward error:", err.message);
        }
        break;
      }

      // Subscription events
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const sub    = event.data.object;
        const meta   = sub.metadata || {};
        const { type, tenantId, agentId } = meta;

        // Agent Pro — per-agent subscription from the agent portal
        if (type === "agentPro" && tenantId && agentId) {
          const isActive = sub.status === "active" || sub.status === "trialing";
          await adminDb
            .collection("tenants").doc(tenantId)
            .collection("agents").doc(agentId)
            .update({
              isAgentPro:               isActive,
              agentProSubscriptionId:   sub.id,
              agentProSubscriptionStatus: sub.status,
            });
          break;
        }

        // Agent Pro Platform — photographer enables for all agents
        if (type === "agentProPlatform" && tenantId) {
          const isActive = sub.status === "active" || sub.status === "trialing";
          await adminDb.collection("tenants").doc(tenantId).update({
            agentProActive:               isActive,
            agentProSubscriptionId:       sub.id,
            agentProSubscriptionStatus:   sub.status,
          });
          break;
        }

        // Regular platform subscription
        if (!tenantId) break;

        // Count seat add-ons from subscription line items
        let addonSeats = 0;
        for (const item of sub.items?.data || []) {
          const priceId = item.price?.id;
          const qty     = item.quantity || 1;
          if (!priceId) continue;
          if (priceId === ADDON_PRICE_IDS.extraSeat) addonSeats += qty;
        }

        await adminDb.collection("tenants").doc(tenantId).update({
          stripeSubscriptionId:  sub.id,
          subscriptionStatus:    sub.status,
          subscriptionPlan:      meta.plan || "solo",
          // Whether the sub is set to cancel at period end (still active until then).
          cancelAtPeriodEnd:     !!sub.cancel_at_period_end,
          subscriptionRenewalAt: sub.current_period_end
            ? new Date(sub.current_period_end * 1000)
            : null,
          addonSeats,
        });
        break;
      }

      case "customer.subscription.deleted": {
        const sub    = event.data.object;
        const meta   = sub.metadata || {};
        const { type, tenantId, agentId } = meta;

        // Agent Pro per-agent
        if (type === "agentPro" && tenantId && agentId) {
          await adminDb
            .collection("tenants").doc(tenantId)
            .collection("agents").doc(agentId)
            .update({ isAgentPro: false, agentProSubscriptionStatus: "canceled" });
          break;
        }

        // Agent Pro platform-wide
        if (type === "agentProPlatform" && tenantId) {
          await adminDb.collection("tenants").doc(tenantId).update({
            agentProActive: false,
            agentProSubscriptionStatus: "canceled",
          });
          break;
        }

        if (!tenantId) break;
        await adminDb.collection("tenants").doc(tenantId).update({
          subscriptionStatus: "canceled",
          cancelAtPeriodEnd:  false,
          addonSeats:         0,
        });
        break;
      }

      // Connected-account status changed — keep the tenant record truthful and
      // invalidate the payment-validation cache so fail-closed checks see the
      // new state immediately.
      case "account.updated": {
        // NOTE: event.data.object is a FROZEN snapshot captured when Stripe first
        // created the event. Resending/retrying a historical event replays its
        // OLD payload — so we must NEVER trust it for eligibility or alerts. We
        // use it only to identify the account, then re-fetch the LIVE account.
        const eventAccountObj = event.data.object || {};
        const accountId = eventAccountObj.id;
        if (!accountId) break;

        // An account id can be stored either as the legacy connect account or as
        // the direct-charges account (post-migration). Match BOTH, and remember
        // which field matched so a legacy event can't be mistaken for direct.
        let tSnap = await adminDb.collection("tenants")
          .where("stripeConnectAccountId", "==", accountId).limit(1).get();
        let matchedField = "legacy";
        if (tSnap.empty) {
          tSnap = await adminDb.collection("tenants")
            .where("paymentMigration.directAccountId", "==", accountId).limit(1).get();
          matchedField = "direct";
        }
        if (tSnap.empty) break;
        const tenantDoc = tSnap.docs[0];
        const tenant = tenantDoc.data() || {};

        // ── Out-of-order / replay guard ──────────────────────────────────────
        // event.created is frozen at the ORIGINAL creation time; a resend reuses
        // it. Skip when we've already processed an event at least this recent for
        // this account — blocks both stale replays and out-of-order delivery.
        const eventCreated = Number(event.created) || 0;
        const lastProcessed = Number(tenant.stripeConnectEventAt) || 0;
        const { assessConnectAccount, invalidateAccountCache, isStaleAccountEvent, shouldAlertAccountRestricted } = await import("@/lib/connect");
        if (isStaleAccountEvent(eventCreated, lastProcessed)) {
          console.log(`[stripe/webhook] account.updated skipped (stale/replayed) acct=${accountId} created=${eventCreated} <= last=${lastProcessed}`);
          break;
        }

        // ── Always assess the LIVE account, never the (possibly stale) payload ─
        let liveAccount = null;
        try {
          liveAccount = await stripe.accounts.retrieve(accountId);
        } catch (e) {
          // Can't confirm live status → never downgrade eligibility or alert.
          console.warn(`[stripe/webhook] account.updated could not retrieve live account ${accountId}: ${e?.message} — skipping state change/alert`);
          break;
        }
        invalidateAccountCache(accountId);
        const assessment = assessConnectAccount(liveAccount);

        const prevOk = tenant.stripeConnectOnboarded === true;

        const update = {
          stripeConnectChargesEnabled: liveAccount.charges_enabled === true,
          stripeConnectPayoutsEnabled: liveAccount.payouts_enabled === true,
          stripeConnectStatus:         assessment.status,
          stripeConnectStatusReason:   assessment.reason || null,
          // Keep the legacy boolean truthful — it must never claim "onboarded"
          // for an account that can't charge or receive payouts.
          stripeConnectOnboarded:      assessment.ok,
          stripeConnectUpdatedAt:      new Date(),
        };
        if (eventCreated) update.stripeConnectEventAt = eventCreated;
        await tenantDoc.ref.update(update);

        // ── Alert ONLY on a genuine ok → not-ok transition (dedup) ───────────
        // Repeated/stale restricted events for an already-known-bad account no
        // longer spam alerts; a live-enabled account never alerts.
        if (shouldAlertAccountRestricted(prevOk, assessment)) {
          const { sendCriticalAlert } = await import("@/lib/alerts");
          sendCriticalAlert({
            type: "connect_account_restricted",
            tenantId: tenantDoc.id,
            expected: { status: "connected" },
            actual:   { status: assessment.status, accountId, accountRole: matchedField },
            message:  `Stripe ${matchedField} account ${accountId} is now ${assessment.status}: ${assessment.reason || "see Stripe dashboard"}.`,
          }).catch(() => {});
        }
        break;
      }

      // A connected account was disconnected from the platform. event.account is
      // the deauthorized account id. CRITICAL (audit §4/§9): disconnecting a
      // LEGACY account must NOT disable an active DIRECT account (and vice-versa).
      // We match ONE account family and touch only that family's fields.
      case "account.application.deauthorized": {
        const deauthId = event.account || event.data?.object?.id || null;
        if (!deauthId) break;

        // Match the DIRECT account first (post-migration active account), then legacy.
        let dSnap = await adminDb.collection("tenants")
          .where("paymentMigration.directAccountId", "==", deauthId).limit(1).get();
        let field = "direct";
        if (dSnap.empty) {
          dSnap = await adminDb.collection("tenants")
            .where("stripeConnectAccountId", "==", deauthId).limit(1).get();
          field = "legacy";
        }
        if (dSnap.empty) {
          console.log(`[stripe/webhook] account.application.deauthorized: no tenant for ${deauthId}`);
          break;
        }
        const dDoc = dSnap.docs[0];
        const dTenant = dDoc.data() || {};

        // planDeauthUpdate enforces field isolation: a legacy deauth returns ONLY
        // legacy connect fields; a direct deauth returns ONLY paymentMigration
        // fields — so a legacy disconnect can never disable an active direct
        // account (and vice-versa). null = already in the target state (idempotent).
        const { planDeauthUpdate, invalidateAccountCache } = await import("@/lib/connect");
        const plan = planDeauthUpdate(field, dTenant);
        if (plan) {
          const tsKey = plan.scope === "legacy" ? "stripeConnectUpdatedAt" : "paymentMigration.updatedAt";
          await dDoc.ref.update({ ...plan.update, [tsKey]: new Date() });
        }
        if (field === "direct") {
          // Direct account disconnected → direct charges will fail. We've already
          // failed closed above; invalidate the cache and alert.
          invalidateAccountCache(deauthId);
          const { sendCriticalAlert } = await import("@/lib/alerts");
          sendCriticalAlert({
            type: "connect_account_deauthorized",
            tenantId: dDoc.id,
            actual:   { accountId: deauthId, accountRole: "direct" },
            message:  `Direct Stripe account ${deauthId} was deauthorized — direct charges are disabled for this tenant until reconnected.`,
          }).catch(() => {});
        }
        break;
      }

      // Dispute (chargeback) lifecycle — see handleDisputeEvent above. Covers
      // BOTH legacy (platform, event.account null) and DIRECT (connected account,
      // event.account = acct_…) charges. Records status/amount/reason/evidence
      // deadline, updates the booking, notifies tenant + platform admin with
      // dedup + out-of-order safety, and NEVER moves money or submits evidence.
      case "charge.dispute.created":
      case "charge.dispute.updated":
      case "charge.dispute.closed":
      case "charge.dispute.funds_withdrawn":
      case "charge.dispute.funds_reinstated": {
        await handleDisputeEvent(event);
        break;
      }

      default:
        break;
    }
  } catch (err) {
    console.error("Webhook handler error:", err);
    // Record a sanitized failure and return non-200 so Stripe retries; the
    // ledger's stale-lock logic lets the retry re-enter and re-run this event.
    await eventRef.update({
      status: "failed",
      error: String(err?.message || "handler error").slice(0, 300),
      lastAttemptAt: new Date(),
    }).catch(() => {});
    return new Response("handler error", { status: 500 });
  }

  await eventRef.update({ status: "completed", completedAt: new Date() }).catch(() => {});
  return new Response("OK", { status: 200 });
}
