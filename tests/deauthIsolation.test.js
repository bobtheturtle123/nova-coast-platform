import { describe, it, expect } from "vitest";
import { planDeauthUpdate } from "@/lib/connect";

// ─────────────────────────────────────────────────────────────────────────────
// account.application.deauthorized isolation (audit §4).
//
// Hard rule: disconnecting (deauthorizing) a LEGACY Express account must touch
// ONLY the legacy stripeConnect* fields, and deauthorizing a DIRECT account must
// touch ONLY the paymentMigration.* fields. A legacy deauth can therefore NEVER
// disable an active direct account, and a direct deauth can never disable the
// legacy connection. These tests lock that isolation in place, plus idempotency
// (a repeated/stale deauth of an already-disconnected account is a no-op).
// ─────────────────────────────────────────────────────────────────────────────

const LEGACY_KEYS = [
  "stripeConnectOnboarded",
  "stripeConnectChargesEnabled",
  "stripeConnectPayoutsEnabled",
  "stripeConnectStatus",
  "stripeConnectStatusReason",
];

describe("planDeauthUpdate — legacy deauthorization", () => {
  it("disables the legacy connection and touches ONLY legacy fields", () => {
    const tenant = {
      stripeConnectAccountId: "acct_LEGACY",
      stripeConnectStatus: "connected",
      // A fully active DIRECT account that must be left untouched.
      paymentMigration: {
        state: "DIRECT_ENABLED",
        directAccountId: "acct_DIRECT",
        directAccountVerified: true,
      },
    };
    const plan = planDeauthUpdate("legacy", tenant);
    expect(plan).not.toBeNull();
    expect(plan.scope).toBe("legacy");

    // Every legacy key is cleared…
    expect(plan.update.stripeConnectOnboarded).toBe(false);
    expect(plan.update.stripeConnectChargesEnabled).toBe(false);
    expect(plan.update.stripeConnectPayoutsEnabled).toBe(false);
    expect(plan.update.stripeConnectStatus).toBe("account_disconnected");
    expect(plan.update.stripeConnectStatusReason).toBe("account.application.deauthorized");

    // …and NO paymentMigration field is present — the active direct account is safe.
    const keys = Object.keys(plan.update);
    expect(keys.some((k) => k.startsWith("paymentMigration"))).toBe(false);
    for (const k of keys) expect(LEGACY_KEYS).toContain(k);
  });

  it("is idempotent — returns null when the legacy account is already disconnected", () => {
    const tenant = { stripeConnectStatus: "account_disconnected" };
    expect(planDeauthUpdate("legacy", tenant)).toBeNull();
  });
});

describe("planDeauthUpdate — direct deauthorization", () => {
  it("unverifies the direct account and touches ONLY paymentMigration fields", () => {
    const tenant = {
      // A still-connected LEGACY account that must be left untouched.
      stripeConnectAccountId: "acct_LEGACY",
      stripeConnectStatus: "connected",
      stripeConnectChargesEnabled: true,
      paymentMigration: {
        state: "DIRECT_ENABLED",
        directAccountId: "acct_DIRECT",
        directAccountVerified: true,
      },
    };
    const plan = planDeauthUpdate("direct", tenant);
    expect(plan).not.toBeNull();
    expect(plan.scope).toBe("direct");

    expect(plan.update["paymentMigration.directAccountVerified"]).toBe(false);
    expect(plan.update["paymentMigration.failedReason"]).toBe("account.application.deauthorized");

    // NO legacy stripeConnect* field is present — the legacy connection is safe.
    const keys = Object.keys(plan.update);
    for (const k of keys) {
      expect(k.startsWith("paymentMigration.")).toBe(true);
      expect(LEGACY_KEYS).not.toContain(k);
    }
  });

  it("is idempotent — returns null when the direct account is already unverified", () => {
    const tenant = { paymentMigration: { directAccountVerified: false } };
    expect(planDeauthUpdate("direct", tenant)).toBeNull();
  });

  it("handles a tenant with no paymentMigration (treats direct as needing the write)", () => {
    const plan = planDeauthUpdate("direct", {});
    expect(plan).not.toBeNull();
    expect(plan.update["paymentMigration.directAccountVerified"]).toBe(false);
  });
});

describe("planDeauthUpdate — cross-contamination is impossible", () => {
  it("a legacy deauth on a tenant with an active direct account never clears direct verification", () => {
    const tenant = {
      stripeConnectStatus: "connected",
      paymentMigration: { state: "DIRECT_ENABLED", directAccountId: "acct_DIRECT", directAccountVerified: true },
    };
    const plan = planDeauthUpdate("legacy", tenant);
    expect(plan.update["paymentMigration.directAccountVerified"]).toBeUndefined();
  });

  it("a direct deauth never flips the legacy connection to disconnected", () => {
    const tenant = {
      stripeConnectStatus: "connected",
      paymentMigration: { directAccountVerified: true },
    };
    const plan = planDeauthUpdate("direct", tenant);
    expect(plan.update.stripeConnectStatus).toBeUndefined();
  });
});
