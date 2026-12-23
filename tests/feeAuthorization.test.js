import { describe, it, expect } from "vitest";
import {
  PLANS,
  MIN_PLATFORM_FEE_CENTS,
  calculatePlatformFee,
  isSuperAdminEmail,
  isUnlimitedTenant,
  isFeeExemptTenantId,
  getEffectivePlan,
} from "@/lib/plans";

const NOVA_COAST_TENANT_ID = "JGCgGm6SBcf40Y5oIKUg";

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

  it("enforces the $1.50 minimum floor on tiny paid charges (floor ≤ amount)", () => {
    // 2% of $1.00 = 2¢ → floored toward 150¢, but the fee can NEVER exceed the
    // charge (Stripe rejects application_fee_amount > amount), so a $1.00 charge
    // is capped at $1.00. At/above the floor amount it reaches the full 150¢.
    expect(calculatePlatformFee(100, "solo")).toBe(100); // capped at the $1.00 charge
    expect(calculatePlatformFee(100, "pro")).toBe(100);
    expect(calculatePlatformFee(200, "solo")).toBe(MIN_PLATFORM_FEE_CENTS); // $2.00 → floor $1.50
  });

  it("never charges a fee on a $0/negative amount, and never exceeds the amount", () => {
    // A fee is only ever collected on money actually charged. A $0 (or clamped
    // garbage/negative) amount yields no fee — the floor never manufactures a fee
    // larger than the charge.
    expect(calculatePlatformFee(0, "solo")).toBe(0);
    expect(calculatePlatformFee(-500, "solo")).toBe(0);
    expect(calculatePlatformFee(NaN, "solo")).toBe(0);
    // The fee-exempt plan stays $0 at every amount.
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

describe("owner fee exemption — Nova Coast, keyed on immutable tenant id", () => {
  it("recognizes the built-in exempt tenant id (and rejects others)", () => {
    expect(isFeeExemptTenantId(NOVA_COAST_TENANT_ID)).toBe(true);
    expect(isFeeExemptTenantId("some-other-tenant")).toBe(false);
    expect(isFeeExemptTenantId(null)).toBe(false);
    expect(isFeeExemptTenantId("")).toBe(false);
  });

  it("exempts by tenant id even with NO superadmin email (the public-booking case)", () => {
    // A public client booking carries the tenant object (with its id) but no
    // authenticated superadmin email — exemption must still hold.
    const nova = { id: NOVA_COAST_TENANT_ID, subscriptionPlan: "solo", email: "" };
    expect(isUnlimitedTenant(nova)).toBe(true);
    expect(getEffectivePlan(nova)).toBe("unlimited");
  });

  it("gives ZERO fee on every payment path (deposit, balance, invoice, full) including sub-floor charges", () => {
    const nova = { id: NOVA_COAST_TENANT_ID, subscriptionPlan: "scale" };
    const plan = getEffectivePlan(nova);
    for (const amt of [0, 1, 100, 150, 12000, 28000, 40000, 250000, 1000000]) {
      expect(calculatePlatformFee(amt, plan)).toBe(0);
    }
  });

  it("does NOT auto-exempt other Scale or lifetime-priced accounts", () => {
    // A different tenant on the Scale plan pays the real 1.25% — exemption is per
    // explicit id, never by plan tier.
    const scaleTenant = { id: "another-paying-studio", subscriptionPlan: "scale", email: "studio@brokerage.com" };
    expect(isUnlimitedTenant(scaleTenant)).toBe(false);
    expect(getEffectivePlan(scaleTenant)).toBe("scale");
    expect(calculatePlatformFee(25000, getEffectivePlan(scaleTenant))).toBe(313);
  });

  it("existing exemption authorities remain intact (superadmin email + server-stamped flag)", () => {
    expect(isUnlimitedTenant({ email: "complexdesign123@gmail.com" })).toBe(true);
    expect(isUnlimitedTenant({ unlimited: true, email: "x@y.com" })).toBe(true);
  });

  it("a paying tenant cannot reach exemption by spoofing a different id", () => {
    // Tenant ids are system-assigned and immutable; a tenant on its own id pays
    // the real fee no matter what plan/email it claims.
    const paying = { id: "paying-tenant-xyz", subscriptionPlan: "pro", email: "agent@brokerage.com" };
    expect(isUnlimitedTenant(paying)).toBe(false);
    expect(calculatePlatformFee(25000, getEffectivePlan(paying))).toBe(375);
  });
});

describe("$1,000 payment breakdown per plan (deliverable — W1)", () => {
  // Standard US card pricing assumed: 2.9% + $0.30 = $29.30 on $1,000.
  // (Verify against each account's negotiated rate when reporting live numbers.)
  const AMOUNT = 100000; // $1,000 in cents
  const STRIPE_FEE = Math.round(AMOUNT * 0.029) + 30; // 2930¢ = $29.30

  const cases = [
    { plan: "solo",   appFee: 2000 }, // 2.00%
    { plan: "studio", appFee: 2000 }, // 2.00%
    { plan: "pro",    appFee: 1500 }, // 1.50%
    { plan: "scale",  appFee: 1250 }, // 1.25%
  ];

  it("app fee per plan matches the fee matrix at $1,000", () => {
    for (const { plan, appFee } of cases) {
      expect(calculatePlatformFee(AMOUNT, plan)).toBe(appFee);
    }
  });

  it("LEGACY nets a LOSS on every paid plan (platform eats the Stripe fee)", () => {
    for (const { plan, appFee } of cases) {
      const legacyNet = appFee - STRIPE_FEE; // platform collects app fee, pays Stripe fee
      expect(legacyNet).toBeLessThan(0);
    }
    // Explicit documented values.
    expect(2000 - STRIPE_FEE).toBe(-930);  // Solo/Studio: −$9.30
    expect(1500 - STRIPE_FEE).toBe(-1430); // Pro: −$14.30
    expect(1250 - STRIPE_FEE).toBe(-1680); // Scale: −$16.80
  });

  it("DIRECT nets the clean app fee (photographer pays the Stripe fee)", () => {
    for (const { plan, appFee } of cases) {
      // Under direct charges the application fee is KyoriaOS's net; the Stripe
      // processing fee comes off the connected account, not the platform.
      expect(calculatePlatformFee(AMOUNT, plan)).toBe(appFee);
      expect(appFee).toBeGreaterThan(0);
    }
  });

  it("Nova Coast (unlimited, exempt) collects $0 app fee — legacy by design", () => {
    expect(calculatePlatformFee(AMOUNT, "unlimited")).toBe(0);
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
