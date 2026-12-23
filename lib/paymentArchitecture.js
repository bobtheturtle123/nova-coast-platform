// ─────────────────────────────────────────────────────────────────────────────
// PAYMENT ARCHITECTURE RESOLVER  (pure logic — no I/O, unit-tested directly)
// ─────────────────────────────────────────────────────────────────────────────
//
// KyoriaOS supports TWO tenant-client payment architectures simultaneously:
//
//   LEGACY  — destination charges on the PLATFORM account
//             (a platform PaymentIntent with transfer_data.destination +
//              application_fee_amount). KyoriaOS is the settlement merchant;
//             statement descriptor + receipts show KYORIAOS; refunds & disputes
//             live on the PLATFORM balance. This is every charge taken before
//             the Direct migration.
//
//   DIRECT  — direct charges ON the tenant's own connected account
//             (a PaymentIntent with application_fee_amount, created with the
//              { stripeAccount: acct_… } request option). The CONNECTED account is the merchant
//             of record; the tenant's verified business name shows on the
//             statement + receipt; the tenant manages refunds/disputes; the
//             tenant pays processing fees; KyoriaOS still collects its
//             application fee. On an eligible controller/Standard config Stripe
//             assumes unrecoverable connected-account losses.
//
// CRITICAL BACKWARD-COMPATIBILITY RULE (spec §5):
//   • NEW bookings resolve their architecture from the TENANT's current
//     migration state (resolveNewPaymentContext).
//   • An EXISTING booking ALWAYS keeps the architecture it was created under
//     (resolveBookingPaymentContext) — a balance / invoice / refund on an old
//     booking must route exactly like its original deposit, even after the
//     tenant migrates. Historical records with no persisted architecture are
//     treated as LEGACY (which is what they truly are).
//   • Changing a tenant's migration flag NEVER reroutes an in-flight payment.
//
// This module decides *which* architecture + account context applies. It never
// talks to Stripe or Firestore; callers supply the already-loaded tenant/booking
// docs and perform the live account verification (lib/connect.js).

import { isFeeExemptTenantId, isUnlimitedTenant } from "@/lib/plans";

export const PAYMENT_ARCHITECTURE = Object.freeze({
  LEGACY: "legacy",
  DIRECT: "direct",
});

// Per-tenant migration lifecycle (spec §6). Stored at tenant.paymentMigration.state.
export const MIGRATION_STATE = Object.freeze({
  LEGACY:               "legacy",               // default — destination charges on platform
  MIGRATION_AVAILABLE:  "migration_available",  // eligible to begin; nothing changed yet
  ONBOARDING_REQUIRED:  "onboarding_required",  // new direct account created, needs onboarding/verification
  READY_FOR_TESTING:    "ready_for_testing",    // direct account verified; sandbox/test only, not live yet
  DIRECT_ENABLED:       "direct_enabled",        // new bookings use direct charges
  MIGRATION_FAILED:     "migration_failed",      // last attempt failed; stays on legacy
});

// Global production kill-switch. Direct charges are DISABLED unless this env flag
// is explicitly truthy, so nothing can route to the new architecture in
// production until the owner turns it on. (Test/sandbox envs set it to "1".)
export function directChargesGloballyEnabled(env = (typeof process !== "undefined" ? process.env : {})) {
  const v = String(env?.STRIPE_DIRECT_CHARGES_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

// Normalize whatever is stored at tenant.paymentMigration into a safe shape.
export function normalizePaymentMigration(raw) {
  const m = raw && typeof raw === "object" ? raw : {};
  const state = Object.values(MIGRATION_STATE).includes(m.state) ? m.state : MIGRATION_STATE.LEGACY;
  return {
    state,
    // The NEW connected account created for direct charges (acct_…). Kept
    // separate from the legacy stripeConnectAccountId so legacy objects never
    // lose their original account reference (spec §5/§6).
    directAccountId: typeof m.directAccountId === "string" && m.directAccountId.startsWith("acct_") ? m.directAccountId : null,
    directAccountVerified: m.directAccountVerified === true,
    // Audit metadata (set by the migration API; never trusted from the client).
    enabledAt:  m.enabledAt  || null,
    enabledBy:  m.enabledBy  || null,
    failedReason: m.failedReason || null,
    updatedAt:  m.updatedAt  || null,
  };
}

// Does this tenant currently take NEW bookings on direct charges?
export function tenantUsesDirectForNewBookings(tenant, env) {
  if (!directChargesGloballyEnabled(env)) return false;
  const m = normalizePaymentMigration(tenant?.paymentMigration);
  return m.state === MIGRATION_STATE.DIRECT_ENABLED && !!m.directAccountId && m.directAccountVerified;
}

/**
 * Resolve the architecture + Stripe account context for a NEW payment created
 * right now for this tenant (new booking deposit/full, standalone purchase).
 *
 * @returns {{
 *   architecture: "legacy"|"direct",
 *   // The connected account id involved. For LEGACY it is the transfer
 *   // destination (charge still lives on the platform). For DIRECT it is the
 *   // account the charge is created ON.
 *   connectedAccountId: string|null,
 *   // The account the Stripe objects (PI/Charge/Refund) actually live on.
 *   chargeAccountMode: "platform"|"connected",
 *   migrationState: string,
 * }}
 */
export function resolveNewPaymentContext(tenant, env) {
  const legacyAccountId = typeof tenant?.stripeConnectAccountId === "string" && tenant.stripeConnectAccountId.startsWith("acct_")
    ? tenant.stripeConnectAccountId : null;

  if (tenantUsesDirectForNewBookings(tenant, env)) {
    const m = normalizePaymentMigration(tenant.paymentMigration);
    return {
      architecture: PAYMENT_ARCHITECTURE.DIRECT,
      connectedAccountId: m.directAccountId,
      chargeAccountMode: "connected",
      migrationState: m.state,
    };
  }
  return {
    architecture: PAYMENT_ARCHITECTURE.LEGACY,
    connectedAccountId: legacyAccountId,
    chargeAccountMode: "platform",
    migrationState: normalizePaymentMigration(tenant?.paymentMigration).state,
  };
}

/**
 * Resolve the architecture + account context for a payment against an EXISTING
 * booking (balance, invoice, reminder, refund, webhook finalization). The
 * booking's own persisted context wins; a historical booking with no persisted
 * architecture is treated as LEGACY on the tenant's legacy account.
 *
 * This is the function that guarantees an old legacy booking stays fully
 * functional after the tenant migrates (spec §5).
 */
export function resolveBookingPaymentContext(booking, tenant) {
  const persisted = booking?.paymentArchitecture;
  const persistedAcct = typeof booking?.stripeAccountId === "string" && booking.stripeAccountId.startsWith("acct_")
    ? booking.stripeAccountId : null;
  const legacyAccountId = typeof tenant?.stripeConnectAccountId === "string" && tenant.stripeConnectAccountId.startsWith("acct_")
    ? tenant.stripeConnectAccountId : null;

  if (persisted === PAYMENT_ARCHITECTURE.DIRECT) {
    return {
      architecture: PAYMENT_ARCHITECTURE.DIRECT,
      // Prefer the account recorded ON the booking; fall back to the tenant's
      // current direct account only if the booking never stored one.
      connectedAccountId: persistedAcct || normalizePaymentMigration(tenant?.paymentMigration).directAccountId || null,
      chargeAccountMode: "connected",
      source: "booking",
    };
  }
  if (persisted === PAYMENT_ARCHITECTURE.LEGACY) {
    return {
      architecture: PAYMENT_ARCHITECTURE.LEGACY,
      connectedAccountId: persistedAcct || legacyAccountId,
      chargeAccountMode: "platform",
      source: "booking",
    };
  }
  // No persisted architecture → historical record → LEGACY (what it truly is).
  return {
    architecture: PAYMENT_ARCHITECTURE.LEGACY,
    connectedAccountId: legacyAccountId,
    chargeAccountMode: "platform",
    source: "inferred-legacy",
  };
}

// Firestore-safe metadata snapshot persisted on each booking/payment record so
// the architecture is self-describing forever (survives future migrations).
export function paymentContextForRecord(ctx) {
  return {
    paymentArchitecture: ctx.architecture,
    // acct_… the charge is created on (direct) or the transfer destination (legacy).
    stripeAccountId: ctx.connectedAccountId || null,
    // Where the Stripe objects live — drives refund/retrieval account context.
    chargeAccountMode: ctx.chargeAccountMode,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// NEW-TENANT ROUTING GUARD (spec §W1 — close the silent legacy fallback)
// ─────────────────────────────────────────────────────────────────────────────
//
// resolveNewPaymentContext() falls back to LEGACY (platform-funded destination
// charges) whenever direct charges are not enabled. That is CORRECT for the
// grandfathered platform owner (Nova Coast) and any fee-exempt/unlimited tenant,
// but for a NEW paying tenant it would silently route a loss-making,
// platform-liable destination charge. This guard fails closed BEFORE a
// PaymentIntent is created so an incorrectly-routed charge is never accepted.

// Typed error so callers can distinguish a routing-policy refusal from a generic
// failure and return a safe "payment setup incomplete" response (never a 500 on
// a core flow, never a silent platform-funded charge).
export class PaymentRoutingError extends Error {
  constructor(message, { code = "NEW_TENANT_DIRECT_REQUIRED", tenantId = null } = {}) {
    super(message);
    this.name = "PaymentRoutingError";
    this.code = code;
    this.tenantId = tenantId;
  }
}

// A tenant is allowed to take NEW payments on the LEGACY architecture only if it
// is explicitly grandfathered: fee-exempt / unlimited (platform owner, keyed on
// immutable tenant id) OR carries an owner-set paymentMigration.legacyGrandfathered
// marker (seeded only for tenants that already have live legacy bookings). This
// marker is never writable by a tenant and there is no runtime API that sets it.
export function isLegacyGrandfatheredTenant(tenant) {
  if (!tenant) return false;
  if (isFeeExemptTenantId(tenant.id)) return true;
  if (isUnlimitedTenant(tenant)) return true;
  const m = tenant.paymentMigration && typeof tenant.paymentMigration === "object" ? tenant.paymentMigration : {};
  return m.legacyGrandfathered === true;
}

/**
 * Assert that the resolved NEW-payment context is one this tenant is permitted to
 * use right now. Pure policy — no I/O. Call AFTER resolveNewPaymentContext and
 * BEFORE creating the PaymentIntent.
 *
 *   • DIRECT context            → always allowed (photographer pays fees, clean app fee).
 *   • LEGACY context + grandfathered tenant → allowed (preserves Nova Coast etc.).
 *   • LEGACY context + any OTHER tenant     → throws PaymentRoutingError.
 *
 * @throws {PaymentRoutingError}
 * @returns the same ctx (for chaining) when allowed.
 */
export function assertNewTenantPaymentAllowed(tenant, env, ctx = resolveNewPaymentContext(tenant, env)) {
  if (ctx.architecture === PAYMENT_ARCHITECTURE.DIRECT) return ctx;
  if (isLegacyGrandfatheredTenant(tenant)) return ctx;
  throw new PaymentRoutingError(
    "New tenant is not permitted to take legacy destination charges. Direct charges must be enabled and verified before accepting payment.",
    { code: "NEW_TENANT_DIRECT_REQUIRED", tenantId: tenant?.id || null }
  );
}

// Determine whether a webhook event belongs to a given booking's architecture.
// event.account is set for connected-account (direct) events and null for
// platform (legacy) events. This prevents a legacy booking from being finalized
// by a direct event (or vice-versa) during a mixed-architecture window.
export function webhookMatchesBookingArchitecture({ eventAccount, booking, tenant }) {
  const ctx = resolveBookingPaymentContext(booking, tenant);
  if (ctx.architecture === PAYMENT_ARCHITECTURE.DIRECT) {
    return !!eventAccount && eventAccount === ctx.connectedAccountId;
  }
  // Legacy charges live on the platform → platform event (no event.account).
  return !eventAccount;
}
