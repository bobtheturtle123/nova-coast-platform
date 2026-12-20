import { describe, it, expect } from "vitest";
import { assessDirectControllerConfig, assessDirectEligibility } from "@/lib/connect";

// A connected account that satisfies both the operational checks (charges/
// payouts/card_payments/no-requirements) AND the direct-charge controller config.
const goodControllerAccount = (over = {}) => ({
  id: "acct_good",
  charges_enabled: true,
  payouts_enabled: true,
  capabilities: { card_payments: "active", transfers: "active" },
  requirements: { currently_due: [], disabled_reason: null },
  controller: {
    losses: { payments: "stripe" },
    fees: { payer: "account" },
    stripe_dashboard: { type: "full" },
    requirement_collection: "stripe",
  },
  ...over,
});

describe("assessDirectControllerConfig — matches the spec §5 contract", () => {
  it("accepts the exact required controller config", () => {
    const c = assessDirectControllerConfig(goodControllerAccount());
    expect(c.ok).toBe(true);
    expect(c.lossesOwner).toBe("stripe");
    expect(c.feesPayer).toBe("account");
    expect(c.dashboardType).toBe("full");
    expect(c.requirementCollection).toBe("stripe");
    expect(c.mismatches).toHaveLength(0);
  });

  it("rejects platform-liable losses (the dangerous misconfiguration)", () => {
    const c = assessDirectControllerConfig(goodControllerAccount({
      controller: { losses: { payments: "application" }, fees: { payer: "account" }, stripe_dashboard: { type: "full" }, requirement_collection: "stripe" },
    }));
    expect(c.ok).toBe(false);
    expect(c.lossesOwner).toBe("application");
    expect(c.mismatches.join(" ")).toMatch(/losses\.payments/);
  });

  it("rejects wrong fee payer and wrong dashboard type", () => {
    const c = assessDirectControllerConfig(goodControllerAccount({
      controller: { losses: { payments: "stripe" }, fees: { payer: "application" }, stripe_dashboard: { type: "express" }, requirement_collection: "stripe" },
    }));
    expect(c.ok).toBe(false);
    expect(c.mismatches.join(" ")).toMatch(/fees\.payer/);
    expect(c.mismatches.join(" ")).toMatch(/stripe_dashboard\.type/);
  });

  it("treats requirement_collection as a soft warning (not a hard block)", () => {
    const c = assessDirectControllerConfig(goodControllerAccount({
      controller: { losses: { payments: "stripe" }, fees: { payer: "account" }, stripe_dashboard: { type: "full" }, requirement_collection: "application" },
    }));
    // Hard-block set is losses/fees/dashboard — all correct here → ok true.
    expect(c.ok).toBe(true);
    expect(c.requirementCollectionOk).toBe(false);
  });

  it("recognizes a standard account's implicit ownership", () => {
    const c = assessDirectControllerConfig({ id: "acct_std", type: "standard" });
    expect(c.lossesOwner).toBe("stripe");
    expect(c.feesPayer).toBe("account");
    expect(c.dashboardType).toBe("full");
    expect(c.ok).toBe(true);
  });
});

describe("assessDirectEligibility — gates migration activation", () => {
  it("is eligible only when operational AND controller config is correct", () => {
    const e = assessDirectEligibility(goodControllerAccount());
    expect(e.ok).toBe(true);
    expect(e.accountOperational).toBe(true);
    expect(e.controllerConfigOk).toBe(true);
    expect(e.stripeAssumesLosses).toBe(true);
  });

  it("blocks activation when controller config is wrong even if the account can charge", () => {
    const e = assessDirectEligibility(goodControllerAccount({
      controller: { losses: { payments: "application" }, fees: { payer: "account" }, stripe_dashboard: { type: "full" }, requirement_collection: "stripe" },
    }));
    expect(e.accountOperational).toBe(true); // can technically charge
    expect(e.controllerConfigOk).toBe(false);
    expect(e.ok).toBe(false);                 // but NOT eligible to activate
    expect(e.status).toBe("controller_config_mismatch");
    expect(e.stripeAssumesLosses).toBe(false);
  });

  it("blocks activation when the account cannot charge yet", () => {
    const e = assessDirectEligibility(goodControllerAccount({ charges_enabled: false }));
    expect(e.ok).toBe(false);
    expect(e.accountOperational).toBe(false);
  });
});
