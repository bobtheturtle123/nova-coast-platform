import { describe, it, expect } from "vitest";
import {
  assessConnectAccount, verifyPiRouting, requireTenantPaymentAccount,
  verifyDirectChargeRouting, assessDirectEligibility, requireTenantDirectAccount,
  PaymentSetupError, TENANT_PAYMENT_SETUP_INCOMPLETE,
  CUSTOMER_PAYMENT_UNAVAILABLE_MESSAGE,
} from "@/lib/connect";

const GOOD_ACCOUNT = {
  id: "acct_good",
  charges_enabled: true,
  payouts_enabled: true,
  capabilities: { card_payments: "active" },
  requirements: { disabled_reason: null, currently_due: [] },
};

describe("assessConnectAccount (fail-closed account checks)", () => {
  it("accepts a fully operational account", () => {
    expect(assessConnectAccount(GOOD_ACCOUNT)).toEqual({ ok: true, status: "connected", reason: null });
  });
  it("rejects a missing account", () => {
    expect(assessConnectAccount(null).ok).toBe(false);
  });
  it("rejects a deleted/disconnected account", () => {
    const r = assessConnectAccount({ ...GOOD_ACCOUNT, deleted: true });
    expect(r.ok).toBe(false);
    expect(r.status).toBe("account_disconnected");
  });
  it("rejects charges_enabled=false", () => {
    const r = assessConnectAccount({ ...GOOD_ACCOUNT, charges_enabled: false });
    expect(r.ok).toBe(false);
    expect(r.status).toBe("charges_disabled");
  });
  it("rejects payouts_enabled=false", () => {
    const r = assessConnectAccount({ ...GOOD_ACCOUNT, payouts_enabled: false });
    expect(r.ok).toBe(false);
    expect(r.status).toBe("payouts_disabled");
  });
  it("rejects an inactive card_payments capability", () => {
    const r = assessConnectAccount({ ...GOOD_ACCOUNT, capabilities: { card_payments: "inactive" } });
    expect(r.ok).toBe(false);
    expect(r.status).toBe("capability_inactive");
  });
  it("rejects accounts with a disabled_reason or outstanding requirements", () => {
    expect(assessConnectAccount({ ...GOOD_ACCOUNT, requirements: { disabled_reason: "requirements.past_due", currently_due: [] } }).status).toBe("restricted");
    expect(assessConnectAccount({ ...GOOD_ACCOUNT, requirements: { disabled_reason: null, currently_due: ["individual.id_number"] } }).status).toBe("information_required");
  });
});

describe("requireTenantPaymentAccount (fail-closed validation)", () => {
  const stripeWith = (account, fail = false) => ({
    accounts: { retrieve: async () => { if (fail) throw new Error("boom"); return account; } },
  });

  it("throws when the tenant has no stored connected account", async () => {
    await expect(requireTenantPaymentAccount({}, { stripeClient: stripeWith(GOOD_ACCOUNT) }))
      .rejects.toMatchObject({ code: TENANT_PAYMENT_SETUP_INCOMPLETE });
  });
  it("ignores client-shaped garbage account ids", async () => {
    await expect(requireTenantPaymentAccount({ stripeConnectAccountId: "not-an-account" }, { stripeClient: stripeWith(GOOD_ACCOUNT) }))
      .rejects.toBeInstanceOf(PaymentSetupError);
  });
  it("throws when charges are disabled", async () => {
    await expect(requireTenantPaymentAccount(
      { stripeConnectAccountId: "acct_charges_off" },
      { stripeClient: stripeWith({ ...GOOD_ACCOUNT, id: "acct_charges_off", charges_enabled: false }) }
    )).rejects.toMatchObject({ code: TENANT_PAYMENT_SETUP_INCOMPLETE });
  });
  it("throws when payouts are disabled", async () => {
    await expect(requireTenantPaymentAccount(
      { stripeConnectAccountId: "acct_payouts_off" },
      { stripeClient: stripeWith({ ...GOOD_ACCOUNT, id: "acct_payouts_off", payouts_enabled: false }) }
    )).rejects.toMatchObject({ code: TENANT_PAYMENT_SETUP_INCOMPLETE });
  });
  it("throws when the card capability is inactive", async () => {
    await expect(requireTenantPaymentAccount(
      { stripeConnectAccountId: "acct_cap_off" },
      { stripeClient: stripeWith({ ...GOOD_ACCOUNT, id: "acct_cap_off", capabilities: { card_payments: "pending" } }) }
    )).rejects.toBeInstanceOf(PaymentSetupError);
  });
  it("throws when the account is deleted", async () => {
    await expect(requireTenantPaymentAccount(
      { stripeConnectAccountId: "acct_deleted" },
      { stripeClient: stripeWith({ id: "acct_deleted", deleted: true }) }
    )).rejects.toBeInstanceOf(PaymentSetupError);
  });
  it("a Stripe retrieval failure does NOT fall back — it throws", async () => {
    await expect(requireTenantPaymentAccount(
      { stripeConnectAccountId: "acct_unreachable" },
      { stripeClient: stripeWith(null, true) }
    )).rejects.toBeInstanceOf(PaymentSetupError);
  });
  it("returns the verified account id for an operational account", async () => {
    const id = await requireTenantPaymentAccount(
      { stripeConnectAccountId: "acct_ok_1" },
      { stripeClient: stripeWith({ ...GOOD_ACCOUNT, id: "acct_ok_1" }) }
    );
    expect(id).toBe("acct_ok_1");
  });
  it("the customer-safe message never mentions Stripe internals", () => {
    expect(CUSTOMER_PAYMENT_UNAVAILABLE_MESSAGE).not.toMatch(/stripe|acct_|compliance/i);
  });
});

describe("verifyPiRouting (post-create + webhook gate)", () => {
  const pi = (over = {}) => ({
    transfer_data: { destination: "acct_tenant" },
    application_fee_amount: 200,
    ...over,
  });

  it("accepts a correctly routed destination charge", () => {
    expect(verifyPiRouting(pi(), "acct_tenant", 200).ok).toBe(true);
  });
  it("flags a platform-only charge (no destination)", () => {
    const r = verifyPiRouting(pi({ transfer_data: null }), "acct_tenant");
    expect(r.ok).toBe(false);
    expect(r.mismatches.join()).toMatch(/platform-only/);
  });
  it("flags the wrong destination", () => {
    const r = verifyPiRouting(pi(), "acct_other");
    expect(r.ok).toBe(false);
    expect(r.mismatches.join()).toMatch(/does not match/);
  });
  it("flags an application fee that differs from the canonical fee", () => {
    const r = verifyPiRouting(pi({ application_fee_amount: 999 }), "acct_tenant", 200);
    expect(r.ok).toBe(false);
    expect(r.mismatches.join()).toMatch(/fee/);
  });
  it("a null PI is a routing failure, never a pass", () => {
    expect(verifyPiRouting(null, "acct_tenant").ok).toBe(false);
  });
});

describe("verifyDirectChargeRouting (direct charge = no destination, on the connected account)", () => {
  it("passes a clean direct charge on the expected account", () => {
    const pi = { transfer_data: null, application_fee_amount: 150 };
    const r = verifyDirectChargeRouting(pi, { expectedAccount: "acct_direct", expectedFeeCents: 150, chargedAccount: "acct_direct" });
    expect(r.ok).toBe(true);
  });
  it("flags a direct charge that still carries a transfer destination (would be a platform charge)", () => {
    const pi = { transfer_data: { destination: "acct_direct" } };
    const r = verifyDirectChargeRouting(pi, { expectedAccount: "acct_direct", chargedAccount: "acct_direct" });
    expect(r.ok).toBe(false);
    expect(r.mismatches.join()).toMatch(/unexpected transfer destination/);
  });
  it("flags a missing connected-account context", () => {
    const r = verifyDirectChargeRouting({ transfer_data: null }, { expectedAccount: "acct_direct", chargedAccount: null });
    expect(r.ok).toBe(false);
    expect(r.mismatches.join()).toMatch(/missing connected-account context/);
  });
  it("flags a charge created on the wrong account", () => {
    const r = verifyDirectChargeRouting({ transfer_data: null }, { expectedAccount: "acct_direct", chargedAccount: "acct_someoneelse" });
    expect(r.ok).toBe(false);
    expect(r.mismatches.join()).toMatch(/does not match tenant direct account/);
  });
  it("a null PI is a routing failure, never a pass", () => {
    expect(verifyDirectChargeRouting(null, { expectedAccount: "acct_direct", chargedAccount: "acct_direct" }).ok).toBe(false);
  });
  it("skips fee check when expectedFeeCents is null (webhook-time verification)", () => {
    const pi = { transfer_data: null, application_fee_amount: 150 };
    const r = verifyDirectChargeRouting(pi, { expectedAccount: "acct_direct", expectedFeeCents: null, chargedAccount: "acct_direct" });
    expect(r.ok).toBe(true);
  });
});

describe("assessDirectEligibility (who bears connected-account losses)", () => {
  const base = {
    id: "acct_direct",
    charges_enabled: true,
    payouts_enabled: true,
    capabilities: { card_payments: "active" },
    requirements: { disabled_reason: null, currently_due: [] },
  };
  it("reports Stripe assumes losses + eligible for a fully-conformant controller config", () => {
    // Eligibility now requires the FULL direct-charge controller contract
    // (losses=stripe, fees.payer=account, dashboard=full), not just losses.
    const r = assessDirectEligibility({ ...base, controller: { losses: { payments: "stripe" }, fees: { payer: "account" }, stripe_dashboard: { type: "full" }, requirement_collection: "stripe" } });
    expect(r.ok).toBe(true);
    expect(r.lossesOwner).toBe("stripe");
    expect(r.stripeAssumesLosses).toBe(true);
    expect(r.dashboardType).toBe("full");
    expect(r.controllerConfigOk).toBe(true);
  });
  it("is NOT eligible when only losses.payments=stripe is set (fees/dashboard missing)", () => {
    const r = assessDirectEligibility({ ...base, controller: { losses: { payments: "stripe" }, stripe_dashboard: { type: "full" } } });
    expect(r.ok).toBe(false);               // fees.payer missing → controller mismatch
    expect(r.controllerConfigOk).toBe(false);
    expect(r.stripeAssumesLosses).toBe(true); // losses owner is still correctly reported
  });
  it("reports platform-liable for an Express/application-losses account", () => {
    const r = assessDirectEligibility({ ...base, controller: { losses: { payments: "application" } } });
    expect(r.lossesOwner).toBe("application");
    expect(r.stripeAssumesLosses).toBe(false);
  });
  it("carries forward a not-ok base assessment", () => {
    const r = assessDirectEligibility({ ...base, charges_enabled: false, controller: { losses: { payments: "stripe" } } });
    expect(r.ok).toBe(false);
  });
});

describe("requireTenantDirectAccount (fail-closed; never falls back to platform)", () => {
  const verifiedAccount = {
    id: "acct_direct",
    charges_enabled: true,
    payouts_enabled: true,
    capabilities: { card_payments: "active" },
    requirements: { disabled_reason: null, currently_due: [] },
  };
  const stripeClient = { accounts: { retrieve: async () => verifiedAccount } };

  it("returns the direct account id for a fully onboarded direct tenant", async () => {
    const tenant = { paymentMigration: { state: "direct_enabled", directAccountId: "acct_direct", directAccountVerified: true } };
    const acct = await requireTenantDirectAccount(tenant, { stripeClient });
    expect(acct).toBe("acct_direct");
  });
  it("throws when the tenant has no direct account id", async () => {
    await expect(requireTenantDirectAccount({ paymentMigration: {} }, { stripeClient })).rejects.toBeInstanceOf(PaymentSetupError);
  });
  it("throws when the live account is restricted (fail closed)", async () => {
    // Distinct account id so the 5-min in-memory assessment cache from the
    // passing case above can't mask this failure.
    const restricted = { accounts: { retrieve: async () => ({ ...verifiedAccount, id: "acct_direct_restricted", charges_enabled: false }) } };
    const tenant = { paymentMigration: { state: "direct_enabled", directAccountId: "acct_direct_restricted", directAccountVerified: true } };
    await expect(requireTenantDirectAccount(tenant, { stripeClient: restricted })).rejects.toBeInstanceOf(PaymentSetupError);
  });
});
