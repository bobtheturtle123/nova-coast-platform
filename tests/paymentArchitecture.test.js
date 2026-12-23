import { describe, it, expect } from "vitest";
import {
  PAYMENT_ARCHITECTURE,
  MIGRATION_STATE,
  directChargesGloballyEnabled,
  normalizePaymentMigration,
  tenantUsesDirectForNewBookings,
  resolveNewPaymentContext,
  resolveBookingPaymentContext,
  paymentContextForRecord,
  webhookMatchesBookingArchitecture,
  assertNewTenantPaymentAllowed,
  isLegacyGrandfatheredTenant,
  PaymentRoutingError,
} from "@/lib/paymentArchitecture";

const ACCT_LEGACY = "acct_legacy123";
const ACCT_DIRECT = "acct_direct999";
// The one builtin fee-exempt tenant id (Nova Coast Media — platform owner).
const NOVA_COAST_ID = "JGCgGm6SBcf40Y5oIKUg";

const ON = { STRIPE_DIRECT_CHARGES_ENABLED: "1" };
const OFF = { STRIPE_DIRECT_CHARGES_ENABLED: "" };

const directEnabledTenant = {
  stripeConnectAccountId: ACCT_LEGACY,
  paymentMigration: {
    state: MIGRATION_STATE.DIRECT_ENABLED,
    directAccountId: ACCT_DIRECT,
    directAccountVerified: true,
  },
};

describe("directChargesGloballyEnabled (kill-switch)", () => {
  it("is off by default / empty / false-ish", () => {
    expect(directChargesGloballyEnabled({})).toBe(false);
    expect(directChargesGloballyEnabled({ STRIPE_DIRECT_CHARGES_ENABLED: "" })).toBe(false);
    expect(directChargesGloballyEnabled({ STRIPE_DIRECT_CHARGES_ENABLED: "0" })).toBe(false);
    expect(directChargesGloballyEnabled({ STRIPE_DIRECT_CHARGES_ENABLED: "no" })).toBe(false);
  });
  it("is on for 1/true/yes/on (case-insensitive)", () => {
    for (const v of ["1", "true", "YES", "On", "true "]) {
      expect(directChargesGloballyEnabled({ STRIPE_DIRECT_CHARGES_ENABLED: v })).toBe(true);
    }
  });
});

describe("normalizePaymentMigration", () => {
  it("defaults missing/garbage to legacy with null account", () => {
    for (const raw of [null, undefined, {}, { state: "bogus" }, 42]) {
      const m = normalizePaymentMigration(raw);
      expect(m.state).toBe(MIGRATION_STATE.LEGACY);
      expect(m.directAccountId).toBeNull();
      expect(m.directAccountVerified).toBe(false);
    }
  });
  it("rejects a non-acct_ direct account id", () => {
    expect(normalizePaymentMigration({ state: "direct_enabled", directAccountId: "garbage" }).directAccountId).toBeNull();
  });
  it("keeps a valid acct_ id + audit metadata", () => {
    const m = normalizePaymentMigration({
      state: "ready_for_testing", directAccountId: ACCT_DIRECT, directAccountVerified: true,
      enabledBy: "owner_1", updatedAt: "2026-12-20",
    });
    expect(m.state).toBe("ready_for_testing");
    expect(m.directAccountId).toBe(ACCT_DIRECT);
    expect(m.enabledBy).toBe("owner_1");
  });
});

describe("tenantUsesDirectForNewBookings", () => {
  it("false when kill-switch is off even if fully migrated", () => {
    expect(tenantUsesDirectForNewBookings(directEnabledTenant, OFF)).toBe(false);
  });
  it("true only when enabled + state direct_enabled + verified acct", () => {
    expect(tenantUsesDirectForNewBookings(directEnabledTenant, ON)).toBe(true);
  });
  it("false if not verified", () => {
    expect(tenantUsesDirectForNewBookings(
      { ...directEnabledTenant, paymentMigration: { ...directEnabledTenant.paymentMigration, directAccountVerified: false } },
      ON,
    )).toBe(false);
  });
  it("false if state not direct_enabled", () => {
    expect(tenantUsesDirectForNewBookings(
      { ...directEnabledTenant, paymentMigration: { ...directEnabledTenant.paymentMigration, state: "ready_for_testing" } },
      ON,
    )).toBe(false);
  });
});

describe("resolveNewPaymentContext (new bookings follow the tenant)", () => {
  it("legacy tenant → platform destination charge on legacy account", () => {
    const ctx = resolveNewPaymentContext({ stripeConnectAccountId: ACCT_LEGACY }, ON);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    expect(ctx.connectedAccountId).toBe(ACCT_LEGACY);
    expect(ctx.chargeAccountMode).toBe("platform");
  });
  it("migrated tenant (flag ON) → direct charge on direct account", () => {
    const ctx = resolveNewPaymentContext(directEnabledTenant, ON);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.DIRECT);
    expect(ctx.connectedAccountId).toBe(ACCT_DIRECT);
    expect(ctx.chargeAccountMode).toBe("connected");
  });
  it("migrated tenant but flag OFF → stays legacy (production-safe default)", () => {
    const ctx = resolveNewPaymentContext(directEnabledTenant, OFF);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    expect(ctx.connectedAccountId).toBe(ACCT_LEGACY);
  });
});

describe("resolveBookingPaymentContext (existing bookings keep their own architecture — §5)", () => {
  it("historical booking with no persisted architecture → inferred legacy", () => {
    const ctx = resolveBookingPaymentContext({}, { stripeConnectAccountId: ACCT_LEGACY });
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    expect(ctx.connectedAccountId).toBe(ACCT_LEGACY);
    expect(ctx.source).toBe("inferred-legacy");
  });
  it("legacy booking stays legacy even after tenant migrates to direct", () => {
    const booking = { paymentArchitecture: "legacy", stripeAccountId: ACCT_LEGACY };
    const ctx = resolveBookingPaymentContext(booking, directEnabledTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    expect(ctx.connectedAccountId).toBe(ACCT_LEGACY);
    expect(ctx.chargeAccountMode).toBe("platform");
  });
  it("direct booking resolves to the account recorded ON the booking", () => {
    const booking = { paymentArchitecture: "direct", stripeAccountId: ACCT_DIRECT };
    const ctx = resolveBookingPaymentContext(booking, directEnabledTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.DIRECT);
    expect(ctx.connectedAccountId).toBe(ACCT_DIRECT);
    expect(ctx.chargeAccountMode).toBe("connected");
  });
  it("direct booking without its own account falls back to tenant's direct account", () => {
    const booking = { paymentArchitecture: "direct" };
    const ctx = resolveBookingPaymentContext(booking, directEnabledTenant);
    expect(ctx.connectedAccountId).toBe(ACCT_DIRECT);
  });
});

describe("paymentContextForRecord (self-describing persistence)", () => {
  it("snapshots architecture + account + mode", () => {
    const rec = paymentContextForRecord(resolveNewPaymentContext(directEnabledTenant, ON));
    expect(rec).toEqual({ paymentArchitecture: "direct", stripeAccountId: ACCT_DIRECT, chargeAccountMode: "connected" });
  });
  it("legacy with no account stores null account", () => {
    const rec = paymentContextForRecord(resolveNewPaymentContext({}, OFF));
    expect(rec.paymentArchitecture).toBe("legacy");
    expect(rec.stripeAccountId).toBeNull();
  });
});

describe("isLegacyGrandfatheredTenant (who may still take legacy charges)", () => {
  it("true for the builtin fee-exempt tenant (Nova Coast)", () => {
    expect(isLegacyGrandfatheredTenant({ id: NOVA_COAST_ID, stripeConnectAccountId: ACCT_LEGACY })).toBe(true);
  });
  it("true for an explicitly unlimited tenant", () => {
    expect(isLegacyGrandfatheredTenant({ id: "t_unl", unlimited: true })).toBe(true);
  });
  it("true for a tenant carrying the owner-set legacyGrandfathered marker", () => {
    expect(isLegacyGrandfatheredTenant({ id: "t_old", paymentMigration: { legacyGrandfathered: true } })).toBe(true);
  });
  it("false for an ordinary new tenant", () => {
    expect(isLegacyGrandfatheredTenant({ id: "t_new", stripeConnectAccountId: ACCT_LEGACY })).toBe(false);
    expect(isLegacyGrandfatheredTenant(null)).toBe(false);
  });
});

describe("assertNewTenantPaymentAllowed (close the silent legacy fallback — §W1)", () => {
  it("allows DIRECT for any tenant", () => {
    const ctx = resolveNewPaymentContext(directEnabledTenant, ON);
    expect(assertNewTenantPaymentAllowed(directEnabledTenant, ON, ctx)).toBe(ctx);
  });
  it("allows LEGACY for the fee-exempt platform owner (Nova Coast grandfathered)", () => {
    const tenant = { id: NOVA_COAST_ID, stripeConnectAccountId: ACCT_LEGACY };
    expect(() => assertNewTenantPaymentAllowed(tenant, OFF)).not.toThrow();
  });
  it("allows LEGACY for a tenant with the legacyGrandfathered marker", () => {
    const tenant = { id: "t_old", stripeConnectAccountId: ACCT_LEGACY, paymentMigration: { legacyGrandfathered: true } };
    expect(() => assertNewTenantPaymentAllowed(tenant, OFF)).not.toThrow();
  });
  it("THROWS for a new paying tenant that resolves to legacy (flag off)", () => {
    const tenant = { id: "t_new", stripeConnectAccountId: ACCT_LEGACY };
    expect(() => assertNewTenantPaymentAllowed(tenant, OFF)).toThrow(PaymentRoutingError);
    try {
      assertNewTenantPaymentAllowed(tenant, OFF);
    } catch (e) {
      expect(e.code).toBe("NEW_TENANT_DIRECT_REQUIRED");
      expect(e.tenantId).toBe("t_new");
    }
  });
  it("THROWS for a new tenant even if 'migrated' but flag OFF (falls back to legacy)", () => {
    const tenant = { ...directEnabledTenant, id: "t_new2" };
    expect(() => assertNewTenantPaymentAllowed(tenant, OFF)).toThrow(PaymentRoutingError);
  });
  it("does NOT throw for a migrated new tenant when flag ON (routes direct)", () => {
    const tenant = { ...directEnabledTenant, id: "t_new3" };
    expect(() => assertNewTenantPaymentAllowed(tenant, ON)).not.toThrow();
  });
});

describe("webhookMatchesBookingArchitecture (cross-architecture isolation — §12)", () => {
  const legacyBooking = { paymentArchitecture: "legacy", stripeAccountId: ACCT_LEGACY };
  const directBooking = { paymentArchitecture: "direct", stripeAccountId: ACCT_DIRECT };
  const tenant = directEnabledTenant;

  it("legacy booking accepts only platform events (no event.account)", () => {
    expect(webhookMatchesBookingArchitecture({ eventAccount: null, booking: legacyBooking, tenant })).toBe(true);
    expect(webhookMatchesBookingArchitecture({ eventAccount: ACCT_DIRECT, booking: legacyBooking, tenant })).toBe(false);
  });
  it("direct booking accepts only its own connected-account events", () => {
    expect(webhookMatchesBookingArchitecture({ eventAccount: ACCT_DIRECT, booking: directBooking, tenant })).toBe(true);
    expect(webhookMatchesBookingArchitecture({ eventAccount: null, booking: directBooking, tenant })).toBe(false);
    expect(webhookMatchesBookingArchitecture({ eventAccount: "acct_someoneelse", booking: directBooking, tenant })).toBe(false);
  });
});
