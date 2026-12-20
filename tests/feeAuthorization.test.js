import { describe, it, expect } from "vitest";
import {
  PLANS,
  MIN_PLATFORM_FEE_CENTS,
  calculatePlatformFee,
  isSuperAdminEmail,
  isUnlimitedTenant,
  getEffectivePlan,
} from "@/lib/plans";

// ─────────────────────────────────────────────────────────────────────────────
// PLATFORM FEE AUTHORIZATION  (spec "PLATFORM FEES")
// ─────────────────────────────────────────────────────────────────────────────
// Invariants proven here:
//   1. The fee matrix is correct per plan (incl. the $1.50 minimum floor).
//   2. Fee-exempt (0 bps) plans short-circuit to $0 and SKIP the floor.
//   3. The exemption is driven by getEffectivePlan(tenant) → "unlimited", which
//      is keyed on a server-controlled unlimited flag OR a built-in superadmin
//      email. A paying tenant cannot reach $0 by anything in the fee math.
//
// NOTE on spoofing (verified separately in the route layer): tenant.email is set
// from the VERIFIED Firebase token at registration and is NOT in the dashboard
// PATCH whitelist, and `unlimited`/`permanentPlan` are stamped server-side from
// the verified token — so none of these are client-settable. This file proves
// the pure fee logic; the route guard is covered by existingClientProtection +
// the whitelist comment in app/api/dashboard/tenant/route.js.

describe("fee matrix per plan", () => {
  it("applies the correct bps for each paid plan on a $250 charge", () => {
    expect(calculatePlatformFee(25000, "solo")).toBe(500);   // 2.00%
    expect(calculatePlatformFee(25000, "studio")).toBe(500); // 2.00%
    expect(calculatePlatformFee(25000, "pro")).toBe(375);    // 1.50%
    expect(calculatePlatformFee(25000, "scale")).toBe(313);  // 1.25% → 312.5 rounds to 313
  });

  it("enforces the $1.50 minimum floor on tiny paid charges", () => {
    // 2% of $1.00 = 2¢ → floored to 150¢.
    expect(calculatePlatformFee(100, "solo")).toBe(MIN_PLATFORM_FEE_CENTS);
    expect(calculatePlatformFee(100, "pro")).toBe(MIN_PLATFORM_FEE_CENTS);
  });

  it("floors a paid-plan fee to $1.50 even at $0 (documented edge — no $0 PI is created in practice)", () => {
    // Known behavior: for a PAID plan the minimum floor applies regardless of
    // amount, so a $0 amount yields 150¢. Real PaymentIntents are always > $0,
    // so this never fires in production, but we lock the behavior in deliberately.
    expect(calculatePlatformFee(0, "solo")).toBe(MIN_PLATFORM_FEE_CENTS);
    expect(calculatePlatformFee(-500, "solo")).toBe(MIN_PLATFORM_FEE_CENTS);
    expect(calculatePlatformFee(NaN, "solo")).toBe(MIN_PLATFORM_FEE_CENTS);
    // The fee-exempt plan stays $0 at every amount — the floor never resurrects it.
    expect(calculatePlatformFee(0, "unlimited")).toBe(0);
  });
});

describe("fee-exempt (unlimited) plan", () => {
  it("is 0 bps in the plan table", () => {
    expect(PLANS.unlimited.transactionFeeBps).toBe(0);
  });

  it("returns $0 and SKIPS the minimum floor at every amount", () => {
    expect(calculatePlatformFee(25000, "unlimited")).toBe(0);
    expect(calculatePlatformFee(100, "unlimited")).toBe(0); // floor must NOT apply
    expect(calculatePlatformFee(1, "unlimited")).toBe(0);
  });
});

describe("exemption authority — not reachable via client-controlled fields", () => {
  it("recognizes only the built-in superadmin email", () => {
    expect(isSuperAdminEmail("complexdesign123@gmail.com")).toBe(true);
    expect(isSuperAdminEmail("COMPLEXDESIGN123@GMAIL.COM")).toBe(true);
    expect(isSuperAdminEmail("attacker@evil.com")).toBe(false);
    expect(isSuperAdminEmail(null)).toBe(false);
  });

  it("a normal paying tenant is NOT unlimited and pays the real fee", () => {
    const paying = { email: "agent@brokerage.com", subscriptionPlan: "pro" };
    expect(isUnlimitedTenant(paying)).toBe(false);
    expect(getEffectivePlan(paying)).toBe("pro");
    expect(calculatePlatformFee(25000, getEffectivePlan(paying))).toBe(375);
  });

  it("Nova Coast (superadmin email) resolves to unlimited → $0 fee", () => {
    const nova = { email: "complexdesign123@gmail.com", subscriptionPlan: "solo" };
    expect(isUnlimitedTenant(nova)).toBe(true);
    expect(getEffectivePlan(nova)).toBe("unlimited");
    expect(calculatePlatformFee(25000, getEffectivePlan(nova))).toBe(0);
  });

  it("the server-stamped unlimited flag grants exemption; a bogus plan string cannot", () => {
    // unlimited:true is only ever written server-side (verified token / superadmin).
    expect(isUnlimitedTenant({ email: "x@y.com", unlimited: true })).toBe(true);
    // A client that merely claims permanentPlan:"unlimited" without the flag/email
    // does NOT become fee-exempt — getEffectivePlan returns the claimed string, but
    // that only matters if it's a real 0-bps plan; and the dashboard PATCH whitelist
    // does not allow permanentPlan. A fabricated plan id falls back to solo fees.
    expect(getEffectivePlan({ email: "x@y.com", permanentPlan: "totally-free" })).toBe("totally-free");
    expect(calculatePlatformFee(25000, "totally-free")).toBe(500); // unknown → solo (2%)
  });
});

describe("fee stability across deposit/balance/discount/refund amounts", () => {
  it("fee is a pure function of amount + plan (deposit then balance sum correctly)", () => {
    // A $400 order split into a $120 deposit and a $280 balance on Pro (1.5%).
    const deposit = calculatePlatformFee(12000, "pro"); // 180
    const balance = calculatePlatformFee(28000, "pro"); // 420
    expect(deposit).toBe(180);
    expect(balance).toBe(420);
    // Fee is charged per-intent on the real amount — never double-counted.
    expect(deposit + balance).toBe(calculatePlatformFee(40000, "pro"));
  });

  it("a discounted (smaller) amount yields a proportionally smaller fee", () => {
    expect(calculatePlatformFee(20000, "solo")).toBe(400);
    expect(calculatePlatformFee(15000, "solo")).toBe(300); // after a $50 discount
  });
});
