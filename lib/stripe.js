import Stripe from "stripe";
import { getAppUrl } from "@/lib/appUrl";
import { assertSandboxPaymentsAllowed } from "@/lib/sandboxGuard";

// Platform Stripe instance (used for subscriptions + connect)
export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: "2024-04-10",
});

// Builds a consistent, human-readable charge description used across every
// payment flow. Shows in the Stripe Dashboard and on the client's Stripe
// receipt, e.g. "Acme Media · Deposit for real estate photography — 123 Main St".
// (Stripe's own account-notification email template can't be customized; this
// is the text we control.)
export function paymentDescription(type, { businessName, address } = {}) {
  const label = {
    deposit: "Deposit for real estate photography",
    balance: "Balance for real estate photography",
    full:    "Real estate photography",
    invoice: "Invoice for real estate photography",
  }[type] || "Real estate photography";
  const biz  = (businessName || "").trim();
  const site = (address || "").trim();
  return [biz && `${biz} ·`, label, site && `— ${site}`].filter(Boolean).join(" ");
}

// ─────────────────────────────────────────────────────────────────────────────
// SUBSCRIPTION PLANS
// ─────────────────────────────────────────────────────────────────────────────


// Per-plan Stripe Price IDs. Env vars override; the hardcoded values are the
// current live monthly Prices so checkout works without extra env config.
// Price IDs are not secret (only the secret key is) — safe to keep in code.
export const PLAN_PRICE_IDS = {
  solo:   process.env.STRIPE_PRICE_SOLO   || "price_1TgT3b8qTZhsQAKq4RR4khl4",
  studio: process.env.STRIPE_PRICE_STUDIO || "price_1TgT4J8qTZhsQAKqis91fRK1",
  pro:    process.env.STRIPE_PRICE_PRO    || "price_1TgT4p8qTZhsQAKqWwsDptOT",
  scale:  process.env.STRIPE_PRICE_SCALE  || "price_1TgT5c8qTZhsQAKq1y7ukbYA",
  // Yearly variants (optional — only needed if offering annual billing)
  solo_yearly:   process.env.STRIPE_PRICE_SOLO_YEARLY,
  studio_yearly: process.env.STRIPE_PRICE_STUDIO_YEARLY,
  pro_yearly:    process.env.STRIPE_PRICE_PRO_YEARLY,
  scale_yearly:  process.env.STRIPE_PRICE_SCALE_YEARLY,
};

// Monthly recurring seat add-on
export const ADDON_PRICE_IDS = {
  extraSeat: process.env.STRIPE_PRICE_ADDON_SEAT,
};

// Listing credit top-up packs
export const TOPUP_PRICE_IDS = {
  pack25:  process.env.STRIPE_PRICE_ADDON_LISTINGS25,
  pack50:  process.env.STRIPE_PRICE_ADDON_LISTINGS50,
  pack100: process.env.STRIPE_PRICE_ADDON_LISTINGS100,
};

// Agent Pro — per-agent recurring subscription
export const AGENT_PRO_PRICE_ID = process.env.STRIPE_PRICE_AGENT_PRO;

// ─────────────────────────────────────────────────────────────────────────────
// STRIPE CONNECT HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a Stripe Connect Express account for a tenant.
 */
export async function createConnectAccount({ email, businessName }) {
  const account = await stripe.accounts.create({
    type: "express",
    email,
    business_type: "individual",
    business_profile: {
      name: businessName,
      mcc: "7221", // Photography studios
      url: getAppUrl(),
    },
    capabilities: {
      card_payments: { requested: true },
      transfers:     { requested: true },
    },
  });
  return account;
}

/**
 * Create a Stripe Connect account configured for DIRECT charges, where the
 * connected account is the merchant of record for its customers' payments.
 *
 * Unlike createConnectAccount (Express, losses + fees on the PLATFORM), this
 * uses explicit v1 controller properties equivalent to a Standard account:
 *   • controller.losses.payments = "stripe"  → Stripe/connected account bears
 *     connected-account losses (disputes, refunds, negative balances), NOT the
 *     platform. This is the core goal of the migration.
 *   • controller.fees.payer = "account"       → connected account pays Stripe
 *     processing fees.
 *   • controller.stripe_dashboard.type = "full" → tenant gets a full Stripe
 *     Dashboard to manage their own payments/refunds/disputes.
 *   • controller.requirement_collection = "stripe" → Stripe collects KYC/
 *     verification (simpler for nontechnical owners).
 *
 * NOTE: Existing Express accounts cannot be converted in place to this config
 * without Stripe's configuration-migration process. For the migration we create
 * a NEW account with this config and connect it per-tenant (see §4/§6). The
 * legacy Express account reference is preserved separately.
 */
export async function createDirectConnectAccount({ email, businessName } = {}) {
  const account = await stripe.accounts.create({
    // Omit top-level `type` when using controller properties (mutually exclusive).
    controller: {
      losses:           { payments: "stripe" },
      fees:             { payer: "account" },
      stripe_dashboard: { type: "full" },
      requirement_collection: "stripe",
    },
    country: "US",
    email,
    business_profile: {
      name: businessName,
      mcc: "7221", // Photography studios
      url: getAppUrl(),
    },
    capabilities: {
      card_payments: { requested: true },
      transfers:     { requested: true },
    },
  });
  return account;
}

/**
 * Generate a Connect onboarding link for a tenant.
 */
export async function createConnectOnboardingLink(accountId, returnTo = "billing") {
  const appUrl = getAppUrl();
  const link = await stripe.accountLinks.create({
    account:     accountId,
    refresh_url: `${appUrl}/api/connect/return?account=${accountId}&to=${returnTo}&refresh=1`,
    return_url:  `${appUrl}/api/connect/return?account=${accountId}&to=${returnTo}`,
    type:        "account_onboarding",
  });
  return link.url;
}

/**
 * Onboarding link for a DIRECT connected account. Separate return target so the
 * connect/return handler can distinguish a direct-account connection from the
 * legacy Express onboarding and self-heal the right tenant migration state.
 */
export async function createDirectOnboardingLink(accountId, returnTo = "payments-direct") {
  return createConnectOnboardingLink(accountId, returnTo);
}

/**
 * Create a payment intent that routes funds to the connected account minus the
 * canonical per-plan platform fee (Solo/Studio 2%, Pro 1.5%, Scale 1.25%,
 * fee-exempt 0%, $1.50 floor on fee-bearing plans).
 *
 * Safety: after creation the PI's routing is ASSERTED — if the transfer
 * destination or application fee doesn't match what we intended, the PI is
 * cancelled, a critical alert fires, and the call throws. A tenant client
 * payment can never silently settle to the wrong account.
 */
export async function createConnectedPaymentIntent({
  amountCents,
  connectedAccountId,
  metadata = {},
  description = "",
  receiptEmail = null,
  planId = "solo",
  idempotencyKey = null,
}) {
  const { calculatePlatformFee, getPlan } = await import("@/lib/plans");
  const cents     = Math.round(Number(amountCents) || 0);
  const feeAmount = calculatePlatformFee(cents, planId);
  const plan      = getPlan(planId);

  const intentData = {
    amount:   cents,
    currency: "usd",
    transfer_data: { destination: connectedAccountId },
    metadata: {
      ...metadata,
      plan:             plan.id,
      feeBps:           String(plan.transactionFeeBps),
      feeCents:         String(feeAmount),
      expectedNetCents: String(Math.max(0, cents - feeAmount)),
    },
    description,
    receipt_email: receiptEmail,
  };

  if (feeAmount > 0) {
    intentData.application_fee_amount = feeAmount;
  }

  const pi = await stripe.paymentIntents.create(
    intentData,
    idempotencyKey ? { idempotencyKey } : undefined
  );

  // Post-create routing assertion (fail closed on any mismatch).
  const { verifyPiRouting } = await import("@/lib/connect");
  const routing = verifyPiRouting(pi, connectedAccountId, feeAmount > 0 ? feeAmount : null);
  if (!routing.ok) {
    try { await stripe.paymentIntents.cancel(pi.id); } catch {}
    const { sendCriticalAlert } = await import("@/lib/alerts");
    sendCriticalAlert({
      type: "payment_routing_mismatch",
      tenantId: metadata.tenantId || null,
      bookingId: metadata.bookingId || null,
      paymentId: pi.id,
      expected: { destination: connectedAccountId, feeCents: feeAmount },
      actual:   { destination: routing.destination, feeCents: pi.application_fee_amount ?? null },
      amountCents: cents,
      message: routing.mismatches.join("; "),
    }).catch(() => {});
    throw new Error("Payment routing verification failed");
  }

  return pi;
}

/**
 * Connected payment_intent_data + enriched metadata for Checkout Sessions —
 * the single way tenant-client checkout links attach their fee + destination.
 */
export async function buildConnectedSessionPaymentData({ amountCents, connectedAccountId, planId, metadata = {} }) {
  const { calculatePlatformFee, getPlan } = await import("@/lib/plans");
  const cents = Math.round(Number(amountCents) || 0);
  const fee   = calculatePlatformFee(cents, planId);
  const plan  = getPlan(planId);
  const enriched = {
    ...metadata,
    plan:             plan.id,
    feeBps:           String(plan.transactionFeeBps),
    feeCents:         String(fee),
    expectedNetCents: String(Math.max(0, cents - fee)),
  };
  const paymentIntentData = {
    metadata: enriched,
    transfer_data: { destination: connectedAccountId },
    ...(fee > 0 ? { application_fee_amount: fee } : {}),
  };
  return { paymentIntentData, enrichedMetadata: enriched, feeCents: fee };
}

// ─────────────────────────────────────────────────────────────────────────────
// DIRECT CHARGES (connected account = merchant of record)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a DIRECT charge ON the connected account. The charge lives on the
 * tenant's account (created with the `stripeAccount` request option), so the
 * tenant is the merchant of record: their verified business name + statement
 * descriptor appear on the customer's bank statement and Stripe receipt, and
 * refunds/disputes settle against the tenant's balance. The platform collects
 * `application_fee_amount` to the platform account. There is NO transfer_data
 * and NO on_behalf_of.
 *
 * Safety: after creation the routing is ASSERTED via verifyDirectChargeRouting
 * (no transfer destination, correct account context, matching fee). On mismatch
 * the PI is cancelled on the connected account, a critical alert fires, and the
 * call throws — never silently falls back to a platform charge.
 */
export async function createDirectPaymentIntent({
  amountCents,
  connectedAccountId,
  metadata = {},
  description = "",
  receiptEmail = null,
  statementDescriptorSuffix = null,
  planId = "solo",
  idempotencyKey = null,
}) {
  if (!connectedAccountId || !String(connectedAccountId).startsWith("acct_")) {
    throw new Error("createDirectPaymentIntent requires a connected account id");
  }
  const { calculatePlatformFee, getPlan } = await import("@/lib/plans");
  const cents     = Math.round(Number(amountCents) || 0);
  const feeAmount = calculatePlatformFee(cents, planId);
  const plan      = getPlan(planId);

  const intentData = {
    amount:   cents,
    currency: "usd",
    metadata: {
      ...metadata,
      architecture:     "direct",
      plan:             plan.id,
      feeBps:           String(plan.transactionFeeBps),
      feeCents:         String(feeAmount),
      expectedNetCents: String(Math.max(0, cents - feeAmount)),
      // Preserve the payer email in metadata so verify/webhook flows can still
      // recover it, even though we intentionally omit receipt_email below.
      ...(receiptEmail ? { payerEmail: String(receiptEmail) } : {}),
    },
    description,
    // NOTE: receipt_email is deliberately NOT set for direct charges. On a direct
    // charge the connected account is the merchant of record, so setting
    // receipt_email would make Stripe auto-send its OWN receipt from the tenant's
    // account — which, combined with the tenant-branded KyoriaOS courtesy receipt
    // (sendReceiptOnce), would deliver TWO receipts for one payment. We send a
    // single tenant-branded receipt from KyoriaOS instead. A tenant who prefers
    // Stripe's native receipt can enable it per-account in their own Stripe
    // Dashboard (full dashboard access); that is their choice to make, not ours.
  };
  if (feeAmount > 0) intentData.application_fee_amount = feeAmount;
  if (statementDescriptorSuffix) {
    intentData.statement_descriptor_suffix = String(statementDescriptorSuffix).slice(0, 22);
  }

  // The request option that makes this a DIRECT charge on the connected account.
  const requestOptions = { stripeAccount: connectedAccountId };
  if (idempotencyKey) requestOptions.idempotencyKey = idempotencyKey;

  const pi = await stripe.paymentIntents.create(intentData, requestOptions);

  const { verifyDirectChargeRouting } = await import("@/lib/connect");
  const routing = verifyDirectChargeRouting(pi, {
    expectedAccount: connectedAccountId,
    expectedFeeCents: feeAmount > 0 ? feeAmount : null,
    chargedAccount: connectedAccountId,
  });
  if (!routing.ok) {
    try { await stripe.paymentIntents.cancel(pi.id, { stripeAccount: connectedAccountId }); } catch {}
    const { sendCriticalAlert } = await import("@/lib/alerts");
    sendCriticalAlert({
      type: "direct_payment_routing_mismatch",
      tenantId: metadata.tenantId || null,
      bookingId: metadata.bookingId || null,
      paymentId: pi.id,
      expected: { account: connectedAccountId, feeCents: feeAmount },
      actual:   { destination: pi.transfer_data?.destination ?? null, feeCents: pi.application_fee_amount ?? null },
      amountCents: cents,
      message: routing.mismatches.join("; "),
    }).catch(() => {});
    throw new Error("Direct payment routing verification failed");
  }

  return pi;
}

/**
 * Unified dispatcher: create a tenant client PaymentIntent in the correct
 * architecture. `architecture` comes from the resolved payment context
 * (lib/paymentArchitecture.js) — "direct" routes to createDirectPaymentIntent
 * (charge on the connected account), anything else uses the LEGACY destination
 * charge on the platform. Both paths fail closed on routing mismatch. Callers
 * persist the architecture + account alongside the booking (§5 compatibility).
 */
export async function createTenantPaymentIntent({ architecture = "legacy", ...opts }) {
  // Sandbox safety: if the migration sandbox guard is active and the environment
  // is not provably a test sandbox (e.g. a live Stripe key is present), refuse to
  // create ANY tenant-customer charge. No-op in production / unrelated previews.
  assertSandboxPaymentsAllowed();
  if (architecture === "direct") {
    return createDirectPaymentIntent(opts);
  }
  return createConnectedPaymentIntent(opts);
}

/**
 * DIRECT-charge Checkout Session payment data + the request options needed to
 * create the session ON the connected account. For direct charges the session
 * itself must be created with `{ stripeAccount }`; the PI carries the
 * application fee (no transfer_data). Returns `requestOptions` so the caller
 * creates the session on the right account.
 */
export async function buildDirectSessionPaymentData({ amountCents, connectedAccountId, planId, metadata = {} }) {
  const { calculatePlatformFee, getPlan } = await import("@/lib/plans");
  const cents = Math.round(Number(amountCents) || 0);
  const fee   = calculatePlatformFee(cents, planId);
  const plan  = getPlan(planId);
  const enriched = {
    ...metadata,
    architecture:     "direct",
    plan:             plan.id,
    feeBps:           String(plan.transactionFeeBps),
    feeCents:         String(fee),
    expectedNetCents: String(Math.max(0, cents - fee)),
  };
  const paymentIntentData = {
    metadata: enriched,
    ...(fee > 0 ? { application_fee_amount: fee } : {}),
  };
  return {
    paymentIntentData,
    enrichedMetadata: enriched,
    feeCents: fee,
    requestOptions: { stripeAccount: connectedAccountId },
  };
}

/**
 * Unified dispatcher for Checkout Session payment data. Returns the
 * payment_intent_data, enriched metadata, fee, and (for direct) the
 * requestOptions to create the session on the connected account. For legacy
 * there are no special request options (session created on the platform).
 */
export async function buildTenantSessionPaymentData({ architecture = "legacy", ...opts }) {
  // Sandbox safety — same chokepoint for Checkout-Session-based tenant payments.
  assertSandboxPaymentsAllowed();
  if (architecture === "direct") {
    return buildDirectSessionPaymentData(opts);
  }
  const legacy = await buildConnectedSessionPaymentData(opts);
  return { ...legacy, requestOptions: undefined };
}
