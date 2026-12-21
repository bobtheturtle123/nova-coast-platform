// Canonical Stripe Connect validation for TENANT CLIENT payments.
//
// Business rule: KyoriaOS never accepts a tenant client's money without a
// verified, operational connected account and a confirmed transfer
// destination. There is NO platform-account fallback — payment creation fails
// closed with TENANT_PAYMENT_SETUP_INCOMPLETE.
//
// Merchant-of-record note: we use DESTINATION CHARGES on the platform account
// (transfer_data.destination + application_fee_amount) WITHOUT on_behalf_of.
// That means KyoriaOS is the settlement merchant / statement descriptor, and
// refunds & disputes live on the platform account. Adding on_behalf_of would
// shift merchant-of-record, descriptors, settlement currency, and dispute
// ownership to the connected account — do not add/remove it without an
// explicit business decision (documented in the payment-safety audit).

export const TENANT_PAYMENT_SETUP_INCOMPLETE = "TENANT_PAYMENT_SETUP_INCOMPLETE";

// Customer-safe message — never exposes Stripe/compliance details.
export const CUSTOMER_PAYMENT_UNAVAILABLE_MESSAGE =
  "This studio is temporarily unable to accept online payments. Please contact the studio directly.";

// Message for the authenticated tenant (dashboard routes).
export const TENANT_PAYMENT_SETUP_MESSAGE =
  "Complete or repair your Stripe payment setup before accepting online client payments.";

export class PaymentSetupError extends Error {
  constructor(reason) {
    super(TENANT_PAYMENT_SETUP_INCOMPLETE);
    this.code = TENANT_PAYMENT_SETUP_INCOMPLETE;
    this.reason = reason; // internal only — never sent to customers
  }
}

// ── Pure assessment of a retrieved Stripe account (unit-tested) ──────────────
// Returns { ok, status, reason }. `status` feeds the tenant-facing setup UI.
export function assessConnectAccount(account) {
  if (!account) return { ok: false, status: "account_missing", reason: "No Stripe account object" };
  if (account.deleted) return { ok: false, status: "account_disconnected", reason: "Account deleted/disconnected" };
  if (account.charges_enabled !== true) {
    return { ok: false, status: "charges_disabled", reason: account.requirements?.disabled_reason || "charges_enabled is false" };
  }
  if (account.payouts_enabled !== true) {
    return { ok: false, status: "payouts_disabled", reason: account.requirements?.disabled_reason || "payouts_enabled is false" };
  }
  const cardCap = account.capabilities?.card_payments;
  if (cardCap && cardCap !== "active") {
    return { ok: false, status: "capability_inactive", reason: `card_payments capability is ${cardCap}` };
  }
  if (account.requirements?.disabled_reason) {
    return { ok: false, status: "restricted", reason: account.requirements.disabled_reason };
  }
  if ((account.requirements?.currently_due || []).length > 0) {
    return { ok: false, status: "information_required", reason: `requirements currently due: ${account.requirements.currently_due.length}` };
  }
  return { ok: true, status: "connected", reason: null };
}

// ── Pure routing verification for a created/settled PaymentIntent ────────────
// Used post-create and in the webhook before any state change.
export function verifyPiRouting(pi, expectedDestination, expectedFeeCents = null) {
  const mismatches = [];
  const destination = pi?.transfer_data?.destination || null;
  if (!destination) mismatches.push("missing transfer destination (platform-only charge)");
  else if (expectedDestination && destination !== expectedDestination) {
    mismatches.push(`destination ${destination} does not match tenant account`);
  }
  if (expectedFeeCents != null) {
    const fee = pi?.application_fee_amount ?? null;
    if (fee !== expectedFeeCents) mismatches.push(`application fee ${fee} != expected ${expectedFeeCents}`);
  }
  return { ok: mismatches.length === 0, destination, mismatches };
}

// ── Pure routing verification for a DIRECT charge ────────────────────────────
// A direct charge lives ON the connected account (created with the stripeAccount
// request option), so — unlike a destination charge — it has NO
// transfer_data.destination. We verify:
//   • the charge is NOT a destination/platform charge (no transfer_data),
//   • the account it was created on / the webhook event.account matches the
//     tenant's expected DIRECT account,
//   • the application fee (if any) matches the authorized platform fee.
// `chargedAccount` is the acct_… the PI was retrieved with, or event.account.
export function verifyDirectChargeRouting(pi, { expectedAccount, expectedFeeCents = null, chargedAccount = null } = {}) {
  const mismatches = [];
  if (!pi) {
    return { ok: false, chargedAccount: null, mismatches: ["payment intent could not be retrieved"] };
  }
  // A direct charge must not carry a transfer destination — that would mean it
  // was routed as a destination charge on the platform instead.
  const dest = pi?.transfer_data?.destination || null;
  if (dest) mismatches.push(`unexpected transfer destination ${dest} on a direct charge`);

  if (!chargedAccount) {
    mismatches.push("missing connected-account context (charge not on a connected account)");
  } else if (expectedAccount && chargedAccount !== expectedAccount) {
    mismatches.push(`charge account ${chargedAccount} does not match tenant direct account`);
  }

  if (expectedFeeCents != null) {
    const fee = pi?.application_fee_amount ?? null;
    if (fee !== expectedFeeCents) mismatches.push(`application fee ${fee} != expected ${expectedFeeCents}`);
  }
  return { ok: mismatches.length === 0, chargedAccount: chargedAccount || null, mismatches };
}

// ── Eligibility of a connected account to accept DIRECT charges ──────────────
// Builds on assessConnectAccount (charges/payouts/capability/requirements) and
// additionally reports the loss-liability owner derived from the account's
// controller config, so the UI + migration gate can tell the owner whether
// Stripe (desired) or the platform (undesired) bears connected-account losses.
// Returns { ok, status, reason, lossesOwner, dashboardType }.
export function assessDirectEligibility(account) {
  const base = assessConnectAccount(account);
  const config = assessDirectControllerConfig(account);
  return {
    // Eligible ONLY when the account is operational (charges/payouts/capability)
    // AND its controller config actually matches the direct-charge contract.
    ok: base.ok && config.ok,
    status: base.ok ? (config.ok ? base.status : "controller_config_mismatch") : base.status,
    reason: base.ok ? (config.ok ? base.reason : config.mismatches.join("; ")) : base.reason,
    accountOperational: base.ok,
    lossesOwner: config.lossesOwner,   // "stripe" (desired) | "application" (platform-liable) | null (unknown)
    stripeAssumesLosses: config.lossesOwner === "stripe",
    feesPayer: config.feesPayer,
    dashboardType: config.dashboardType,
    requirementCollection: config.requirementCollection,
    controllerConfigOk: config.ok,
    controllerMismatches: config.mismatches,
  };
}

// ── Verify the RETURNED Accounts-v1 controller config matches the direct-charge
// contract (spec §5): losses.payments=stripe, fees.payer=account,
// stripe_dashboard.type=full, requirement_collection=stripe. We read the ACTUAL
// values Stripe returns — never assume the create-time config stuck. Returns
// { ok, lossesOwner, feesPayer, dashboardType, requirementCollection, mismatches[] }.
export function assessDirectControllerConfig(account) {
  const c = account?.controller || {};
  // Standard accounts (type:"standard") imply the same ownership even if the
  // granular controller object isn't expanded.
  const isStandard = account?.type === "standard";

  const lossesOwner = c?.losses?.payments || (isStandard ? "stripe" : null) || null;
  const feesPayer   = c?.fees?.payer || (isStandard ? "account" : null) || null;
  const dashboardType = c?.stripe_dashboard?.type || (isStandard ? "full" : (account?.type || null));
  const requirementCollection = c?.requirement_collection || (isStandard ? "stripe" : null) || null;

  const mismatches = [];
  if (lossesOwner !== "stripe") mismatches.push(`controller.losses.payments is "${lossesOwner}" (want "stripe")`);
  if (feesPayer !== "account") mismatches.push(`controller.fees.payer is "${feesPayer}" (want "account")`);
  if (dashboardType !== "full") mismatches.push(`controller.stripe_dashboard.type is "${dashboardType}" (want "full")`);
  // requirement_collection "stripe" is desired but not strictly required for
  // safety — treat a mismatch as a soft warning, not a hard block.
  const requirementCollectionOk = requirementCollection === "stripe";

  return {
    ok: mismatches.length === 0,
    lossesOwner,
    feesPayer,
    dashboardType,
    requirementCollection,
    requirementCollectionOk,
    mismatches,
  };
}

/**
 * Validate that a tenant can safely receive DIRECT-charge client payments on its
 * migrated connected account. Mirrors requireTenantPaymentAccount's fail-closed
 * contract but targets the tenant's paymentMigration.directAccountId. Never
 * falls back to the platform or to the legacy account.
 */
export async function requireTenantDirectAccount(tenant, { stripeClient } = {}) {
  const { normalizePaymentMigration } = await import("@/lib/paymentArchitecture");
  const m = normalizePaymentMigration(tenant?.paymentMigration);
  const accountId = m.directAccountId;
  if (!accountId || !accountId.startsWith("acct_")) {
    throw new PaymentSetupError("Tenant has no verified direct-charge connected account");
  }
  const cached = accountCache.get(accountId);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    if (!cached.assessment.ok) throw new PaymentSetupError(cached.assessment.reason);
    return accountId;
  }
  let account;
  try {
    const s = stripeClient || (await import("@/lib/stripe")).stripe;
    account = await s.accounts.retrieve(accountId);
  } catch (e) {
    throw new PaymentSetupError(`Stripe direct account retrieval failed: ${e?.message}`);
  }
  const assessment = assessConnectAccount(account);
  accountCache.set(accountId, { at: Date.now(), assessment });
  if (!assessment.ok) throw new PaymentSetupError(`${assessment.status}: ${assessment.reason}`);
  return accountId;
}

// ── Live validation (retrieves the account from Stripe) ─────────────────────
// Short-lived in-memory cache; invalidated by the account.updated webhook
// (same-instance) and bounded by TTL everywhere else.
const CACHE_TTL_MS = 5 * 60 * 1000;
const accountCache = new Map(); // acctId -> { at, assessment }

export function invalidateAccountCache(accountId) {
  if (accountId) accountCache.delete(accountId);
}

// ── account.updated decision rules (pure; unit-tested) ──────────────────────
// Stripe freezes event.data.object and event.created at the moment the event is
// first created. Resending or retrying a historical event replays that OLD
// payload and OLD timestamp, which previously caused false "restricted" alerts
// and could overwrite current status. These two helpers encode the guards that
// fixed that bug so they can be regression-tested independently of the handler.

/**
 * True when an account.updated event should be skipped as stale / out-of-order.
 * We skip when this account has already had an event at least as recent as this
 * one processed. Missing/zero timestamps are treated as "not stale" (process it)
 * so the very first event for an account is never dropped.
 */
export function isStaleAccountEvent(eventCreated, lastProcessed) {
  const ec = Number(eventCreated) || 0;
  const lp = Number(lastProcessed) || 0;
  return ec > 0 && lp > 0 && ec <= lp;
}

/**
 * True only on a genuine ok → not-ok transition. An account that is live-ok
 * never alerts; an already-known-bad account does not re-alert on repeated or
 * stale restricted events. `assessment` is the result of assessConnectAccount
 * run against the LIVE (re-fetched) account, never the frozen event payload.
 */
export function shouldAlertAccountRestricted(prevOk, assessment) {
  return prevOk === true && !!assessment && assessment.ok === false;
}

/**
 * Decide how to react to an account.application.deauthorized event, enforcing
 * the hard isolation rule: disconnecting a LEGACY account must only touch legacy
 * connect fields, and disconnecting a DIRECT account must only touch the
 * paymentMigration fields. A legacy deauth can therefore NEVER disable an active
 * direct account, and vice-versa.
 *
 * @param field  "legacy" | "direct" — which account family the id matched
 * @param tenant server-loaded tenant doc (for idempotency)
 * @returns null when nothing needs to change (idempotent), otherwise
 *          { scope, update } where `update` contains ONLY that family's fields.
 */
export function planDeauthUpdate(field, tenant) {
  if (field === "legacy") {
    if (tenant?.stripeConnectStatus === "account_disconnected") return null;
    return {
      scope: "legacy",
      update: {
        stripeConnectOnboarded:      false,
        stripeConnectChargesEnabled: false,
        stripeConnectPayoutsEnabled: false,
        stripeConnectStatus:         "account_disconnected",
        stripeConnectStatusReason:   "account.application.deauthorized",
      },
    };
  }
  // direct
  const m = tenant?.paymentMigration || {};
  if (m.directAccountVerified === false) return null;
  return {
    scope: "direct",
    update: {
      "paymentMigration.directAccountVerified": false,
      "paymentMigration.failedReason":          "account.application.deauthorized",
    },
  };
}

/**
 * Validates that a tenant can safely receive client payments.
 * Returns the verified connected-account id, or throws PaymentSetupError.
 * NEVER trusts client input — callers must pass the server-loaded tenant doc.
 */
export async function requireTenantPaymentAccount(tenant, { stripeClient } = {}) {
  const accountId = tenant?.stripeConnectAccountId;
  if (!accountId || typeof accountId !== "string" || !accountId.startsWith("acct_")) {
    throw new PaymentSetupError("Tenant has no stored connected account id");
  }

  const cached = accountCache.get(accountId);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    if (!cached.assessment.ok) throw new PaymentSetupError(cached.assessment.reason);
    return accountId;
  }

  let account;
  try {
    const s = stripeClient || (await import("@/lib/stripe")).stripe;
    account = await s.accounts.retrieve(accountId);
  } catch (e) {
    // Retrieval failure must NOT fall back to the platform account.
    throw new PaymentSetupError(`Stripe account retrieval failed: ${e?.message}`);
  }

  const assessment = assessConnectAccount(account);
  accountCache.set(accountId, { at: Date.now(), assessment });
  if (!assessment.ok) throw new PaymentSetupError(`${assessment.status}: ${assessment.reason}`);
  return accountId;
}

// Standard fail-closed HTTP responses.
export function customerPaymentBlockedResponse() {
  return Response.json(
    { error: CUSTOMER_PAYMENT_UNAVAILABLE_MESSAGE, code: TENANT_PAYMENT_SETUP_INCOMPLETE },
    { status: 403 }
  );
}
export function tenantPaymentBlockedResponse() {
  return Response.json(
    { error: TENANT_PAYMENT_SETUP_MESSAGE, code: TENANT_PAYMENT_SETUP_INCOMPLETE },
    { status: 403 }
  );
}
