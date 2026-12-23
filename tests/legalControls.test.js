import { describe, it, expect } from "vitest";
import { media, eligible, notices, fits } from "../lib/legal/controls.js";

// Ported from the V2 legal package reference suite (controls.test.mjs) to lock
// the pure policy predicates. Same assertions, vitest form.
const d = 86400000;
const at = (t, args = {}) => media({ start: 0, now: t, ...args });

describe("media retention lifecycle", () => {
  it("exact anniversary boundaries", () => {
    expect(at(90 * d - 1).original).toBe(true);
    expect(at(90 * d).original).toBe(false);
    expect(at(365 * d - 1).rendition).toBe(true);
    expect(at(365 * d).rendition).toBe(false);
  });

  it("closure, extension and earlier expiry", () => {
    const x = { end: 80 * d, extension: 500 * d };
    expect(at(80 * d, x).publicEligible).toBe(false);
    expect(at(90 * d, x).exportWindow).toBe(true);
    expect(at(90 * d, x).original).toBe(false);
    expect(at(110 * d, x).rendition).toBe(false);
    expect(at(400 * d, { extension: 500 * d }).rendition).toBe(true);
    expect(media({ now: 1 }).review).toBe(true);
  });
});

const v = {
  sameMode: true,
  sellerPaysFees: true,
  activeCapabilities: true,
  chargesEnabled: true,
  direct: true,
  approvedOrder: true,
};

describe("seller-payment eligibility", () => {
  it("payment configuration (v1/v2 shapes, fail-closed)", () => {
    const a = { id: "a", controller: { losses: { payments: "stripe" } } };
    expect(eligible(a, 1, "a", v)).toBe(true);
    expect(eligible({ id: "a", defaults: { responsibilities: { losses_collector: "stripe" } } }, 2, "a", v)).toBe(true);
    expect(eligible(a, 2, "a", v)).toBe(false);
    expect(eligible(a, 1, "b", v)).toBe(false);
    expect(eligible(a, 1, "a", { ...v, direct: false })).toBe(false);
    a.controller.losses.payments = "application";
    expect(eligible(a, 1, "a", v)).toBe(false);
  });
});

describe("billing notice windows", () => {
  it("notices", () => {
    expect(notices(30, { annual: true, feeChange: true })).toEqual(["renewal", "advance"]);
    expect(notices(14, { feeChange: true })).toEqual(["fee"]);
    expect(notices(10, { longPromo: true })).toEqual(["promo"]);
  });
});

describe("spend/usage caps", () => {
  it("all caps", () => {
    const c = { limit: 10, used: 6, reserved: 3, cost: 1 };
    expect(fits([c])).toBe(true);
    expect(fits([c, { ...c, cost: 2 }])).toBe(false);
    expect(fits([])).toBe(false);
    expect(fits([{}])).toBe(false);
  });
});
