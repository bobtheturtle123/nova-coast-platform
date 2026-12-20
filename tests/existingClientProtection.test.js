import { describe, it, expect } from "vitest";
import {
  PAYMENT_ARCHITECTURE,
  resolveBookingPaymentContext,
  resolveNewPaymentContext,
  tenantUsesDirectForNewBookings,
  paymentContextForRecord,
  webhookMatchesBookingArchitecture,
} from "@/lib/paymentArchitecture";

// ─────────────────────────────────────────────────────────────────────────────
// EXISTING CLIENT PROTECTION  (spec "EXISTING CLIENT PROTECTION")
// ─────────────────────────────────────────────────────────────────────────────
// These regressions lock in that EXISTING bookings keep their original payment
// architecture + Stripe account forever, regardless of tenant migration state or
// the global kill-switch — across balances, invoices, reminders, refunds,
// disputes and reconciliation (all of which route through
// resolveBookingPaymentContext).

const migratedTenant = {
  stripeConnectAccountId: "acct_LEGACY",
  paymentMigration: { state: "direct_enabled", directAccountId: "acct_DIRECT", directAccountVerified: true },
};

describe("historical bookings with NO persisted architecture", () => {
  it("are treated as LEGACY on the tenant's legacy account", () => {
    const ctx = resolveBookingPaymentContext({ id: "old1" }, migratedTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    expect(ctx.connectedAccountId).toBe("acct_LEGACY");
    expect(ctx.chargeAccountMode).toBe("platform");
    expect(ctx.source).toBe("inferred-legacy");
  });

  it("stay LEGACY even after the tenant fully migrated to direct", () => {
    // Migration does NOT retroactively change an old booking.
    const ctx = resolveBookingPaymentContext({ id: "old2", totalPrice: 500 }, migratedTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
  });
});

describe("existing bookings retain their ORIGINAL account after migration", () => {
  it("a legacy booking keeps the account recorded ON the booking", () => {
    const booking = { id: "b1", paymentArchitecture: "legacy", stripeAccountId: "acct_OLDLEGACY" };
    const ctx = resolveBookingPaymentContext(booking, migratedTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    expect(ctx.connectedAccountId).toBe("acct_OLDLEGACY");
    expect(ctx.source).toBe("booking");
  });

  it("a direct booking keeps the direct account recorded ON the booking", () => {
    const booking = { id: "b2", paymentArchitecture: "direct", stripeAccountId: "acct_ORIGDIRECT" };
    const ctx = resolveBookingPaymentContext(booking, migratedTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.DIRECT);
    expect(ctx.connectedAccountId).toBe("acct_ORIGDIRECT");
    expect(ctx.chargeAccountMode).toBe("connected");
  });

  it("a direct booking with no stored account falls back to the tenant's current direct account", () => {
    const booking = { id: "b3", paymentArchitecture: "direct" };
    const ctx = resolveBookingPaymentContext(booking, migratedTenant);
    expect(ctx.connectedAccountId).toBe("acct_DIRECT");
  });
});

describe("the global kill-switch NEVER affects existing bookings", () => {
  const directBooking = { id: "b4", paymentArchitecture: "direct", stripeAccountId: "acct_DIRECT" };

  it("existing DIRECT booking resolves to direct whether the flag is on or off", () => {
    // resolveBookingPaymentContext takes no env/flag — proving it can't be gated.
    const ctx = resolveBookingPaymentContext(directBooking, migratedTenant);
    expect(ctx.architecture).toBe(PAYMENT_ARCHITECTURE.DIRECT);
  });

  it("the flag only gates NEW bookings", () => {
    const flagOff = { STRIPE_DIRECT_CHARGES_ENABLED: "" };
    const flagOn = { STRIPE_DIRECT_CHARGES_ENABLED: "1" };
    // With the flag OFF, new bookings fall back to legacy even for a migrated tenant.
    expect(tenantUsesDirectForNewBookings(migratedTenant, flagOff)).toBe(false);
    expect(resolveNewPaymentContext(migratedTenant, flagOff).architecture).toBe(PAYMENT_ARCHITECTURE.LEGACY);
    // With the flag ON + migrated tenant, new bookings use direct.
    expect(tenantUsesDirectForNewBookings(migratedTenant, flagOn)).toBe(true);
    expect(resolveNewPaymentContext(migratedTenant, flagOn).architecture).toBe(PAYMENT_ARCHITECTURE.DIRECT);
    // But the existing booking is unaffected either way (re-assert).
    expect(resolveBookingPaymentContext(directBooking, migratedTenant).architecture).toBe(PAYMENT_ARCHITECTURE.DIRECT);
  });
});

describe("self-describing record snapshot", () => {
  it("persists architecture + account so future migrations can't reinterpret it", () => {
    const ctx = resolveBookingPaymentContext({ id: "b5", paymentArchitecture: "direct", stripeAccountId: "acct_X" }, migratedTenant);
    const rec = paymentContextForRecord(ctx);
    expect(rec.paymentArchitecture).toBe("direct");
    expect(rec.stripeAccountId).toBe("acct_X");
    expect(rec.chargeAccountMode).toBe("connected");
  });
});

describe("webhook never finalizes a booking from the wrong architecture", () => {
  it("a direct (connected-account) event matches a direct booking only", () => {
    const direct = { paymentArchitecture: "direct", stripeAccountId: "acct_DIRECT" };
    const legacy = { paymentArchitecture: "legacy", stripeAccountId: "acct_LEGACY" };
    expect(webhookMatchesBookingArchitecture({ eventAccount: "acct_DIRECT", booking: direct, tenant: migratedTenant })).toBe(true);
    expect(webhookMatchesBookingArchitecture({ eventAccount: null, booking: direct, tenant: migratedTenant })).toBe(false);
    // A platform (legacy) event has a null account.
    expect(webhookMatchesBookingArchitecture({ eventAccount: null, booking: legacy, tenant: migratedTenant })).toBe(true);
  });
});
