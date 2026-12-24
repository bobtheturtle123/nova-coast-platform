import { describe, it, expect } from "vitest";
import { reconcilePayment, PAYMENT_TOLERANCE_CENTS, tipCentsForPayment, serviceCapturedCents } from "@/lib/paymentReconcile";

// All amounts are integer CENTS. Booking "doc" figures (depositAmount/totalPrice/
// remainingBalance) are dollars in the app, but this module is fed cents by the
// finalizers, so every value here is cents.

describe("reconcilePayment — deposit", () => {
  it("covered deposit: marks depositPaid + requested, leaves total-minus-deposit owed, no unlock", () => {
    const r = reconcilePayment({
      type: "deposit",
      capturedCents: 25000,          // $250 captured
      expectedOwedCents: 25000,      // $250 deposit expected
      totalCents: 100000,            // $1000 total
    });
    expect(r.covered).toBe(true);
    expect(r.shortfallCents).toBe(0);
    expect(r.unlockGallery).toBe(false);
    expect(r.updates.depositPaid).toBe(true);
    expect(r.updates.status).toBe("requested");
    expect(r.updates.paidInFull).toBeUndefined();
    expect(r.updates.remainingBalance).toBe(750); // dollars: (100000-25000)/100
  });

  it("short deposit (stale smaller link): more stays owed, never completes", () => {
    const r = reconcilePayment({
      type: "deposit",
      capturedCents: 20000,          // captured only $200
      expectedOwedCents: 25000,      // $250 expected
      totalCents: 100000,
    });
    expect(r.covered).toBe(false);
    expect(r.shortfallCents).toBe(5000);
    expect(r.unlockGallery).toBe(false);
    expect(r.updates.depositPaid).toBe(true);
    // remainder computed from what actually arrived → MORE owed, not less
    expect(r.updates.remainingBalance).toBe(800); // (100000-20000)/100
    expect(r.updates.paidInFull).toBeUndefined();
  });

  it("deposit that happens to cover the whole total completes + unlocks", () => {
    const r = reconcilePayment({
      type: "deposit",
      capturedCents: 100000,
      expectedOwedCents: 100000,
      totalCents: 100000,
    });
    expect(r.covered).toBe(true);
    expect(r.unlockGallery).toBe(true);
    expect(r.updates.paidInFull).toBe(true);
    expect(r.updates.balancePaid).toBe(true);
    expect(r.updates.remainingBalance).toBe(0);
  });
});

describe("reconcilePayment — full", () => {
  it("covered full payment completes + unlocks", () => {
    const r = reconcilePayment({
      type: "full",
      capturedCents: 100000,
      expectedOwedCents: 100000,
      totalCents: 100000,
    });
    expect(r.covered).toBe(true);
    expect(r.unlockGallery).toBe(true);
    expect(r.updates.depositPaid).toBe(true);
    expect(r.updates.balancePaid).toBe(true);
    expect(r.updates.paidInFull).toBe(true);
    expect(r.updates.remainingBalance).toBe(0);
    expect(r.updates.status).toBe("requested");
  });

  it("under-captured full payment ('paying only half') does NOT complete or unlock", () => {
    const r = reconcilePayment({
      type: "full",
      capturedCents: 50000,          // only half of a $1000 total captured
      expectedOwedCents: 100000,
      totalCents: 100000,
    });
    expect(r.covered).toBe(false);
    expect(r.shortfallCents).toBe(50000);
    expect(r.unlockGallery).toBe(false);
    expect(r.updates.paidInFull).toBeUndefined();
    expect(r.updates.balancePaid).toBeUndefined();
    expect(r.updates.depositPaid).toBe(true);
    expect(r.updates.remainingBalance).toBe(500); // (100000-50000)/100
    expect(r.updates.status).toBe("requested");
  });
});

describe("reconcilePayment — balance", () => {
  it("covered balance completes + unlocks + marks completed", () => {
    const r = reconcilePayment({
      type: "balance",
      capturedCents: 75000,
      expectedOwedCents: 75000,
      totalCents: 100000,
      currentRemainingCents: 75000,
    });
    expect(r.covered).toBe(true);
    expect(r.unlockGallery).toBe(true);
    expect(r.updates.balancePaid).toBe(true);
    expect(r.updates.paidInFull).toBe(true);
    expect(r.updates.remainingBalance).toBe(0);
    expect(r.updates.status).toBe("completed");
  });

  it("partial balance payment reduces owed but keeps booking open + gallery locked", () => {
    const r = reconcilePayment({
      type: "balance",
      capturedCents: 30000,          // paid $300 of a $750 remaining
      expectedOwedCents: 75000,
      totalCents: 100000,
      currentRemainingCents: 75000,
    });
    expect(r.covered).toBe(false);
    expect(r.shortfallCents).toBe(45000);
    expect(r.unlockGallery).toBe(false);
    expect(r.updates.balancePaid).toBeUndefined();
    expect(r.updates.paidInFull).toBeUndefined();
    expect(r.updates.remainingBalance).toBe(450); // (75000-30000)/100
  });
});

describe("reconcilePayment — tolerance & edge cases", () => {
  it("default tolerance absorbs a 1-cent rounding short", () => {
    expect(PAYMENT_TOLERANCE_CENTS).toBe(1);
    const r = reconcilePayment({
      type: "full",
      capturedCents: 99999,
      expectedOwedCents: 100000,
      totalCents: 100000,
    });
    expect(r.covered).toBe(true);
    expect(r.updates.paidInFull).toBe(true);
  });

  it("2-cent short beyond tolerance is a real shortfall", () => {
    const r = reconcilePayment({
      type: "full",
      capturedCents: 99998,
      expectedOwedCents: 100000,
      totalCents: 100000,
    });
    expect(r.covered).toBe(false);
  });

  it("overpayment (tip/rounding above expected) is covered", () => {
    const r = reconcilePayment({
      type: "balance",
      capturedCents: 80000,
      expectedOwedCents: 75000,
      totalCents: 100000,
      currentRemainingCents: 75000,
    });
    expect(r.covered).toBe(true);
    expect(r.shortfallCents).toBe(0);
  });

  it("negative / NaN inputs are clamped to 0, not completed on garbage", () => {
    const r = reconcilePayment({
      type: "balance",
      capturedCents: -500,
      expectedOwedCents: 75000,
      totalCents: 100000,
      currentRemainingCents: 75000,
    });
    expect(r.capturedCents).toBe(0);
    expect(r.covered).toBe(false);
    expect(r.updates.remainingBalance).toBe(750);
  });

  it("throws on an unknown payment type", () => {
    expect(() => reconcilePayment({ type: "tip", capturedCents: 1, expectedOwedCents: 1, totalCents: 1 }))
      .toThrow(/unknown type/);
  });
});

describe("tip exclusion — tipCentsForPayment", () => {
  it("prefers PaymentIntent metadata tipCents when present", () => {
    expect(tipCentsForPayment({ metadata: { tipCents: "2000" } }, { tipAmount: 50 }, "deposit")).toBe(2000);
    expect(tipCentsForPayment({ metadata: { tipCents: 0 } }, { tipAmount: 50 }, "deposit")).toBe(0);
  });

  it("falls back to booking.tipAmount (dollars→cents) for the first payment", () => {
    expect(tipCentsForPayment({ metadata: {} }, { tipAmount: 20 }, "deposit")).toBe(2000);
    expect(tipCentsForPayment({}, { tipAmount: 15.5 }, "full")).toBe(1550);
  });

  it("balance payments carry no tip unless metadata says so", () => {
    expect(tipCentsForPayment({ metadata: {} }, { tipAmount: 20 }, "balance")).toBe(0);
    expect(tipCentsForPayment({ metadata: { tipCents: 500 } }, { tipAmount: 20 }, "balance")).toBe(500);
  });

  it("ignores negative / NaN metadata and falls back", () => {
    expect(tipCentsForPayment({ metadata: { tipCents: -5 } }, { tipAmount: 10 }, "deposit")).toBe(1000);
    expect(tipCentsForPayment({ metadata: { tipCents: "abc" } }, { tipAmount: 10 }, "deposit")).toBe(1000);
  });
});

describe("tip exclusion — serviceCapturedCents", () => {
  it("strips the tip out of the captured amount", () => {
    // $250 deposit + $20 tip captured = $270; only $250 is toward the service.
    expect(serviceCapturedCents({ metadata: { tipCents: 2000 } }, {}, "deposit", 27000)).toBe(25000);
  });

  it("a tip does NOT let an underpaid service read as covered", () => {
    // Service total $1000, captured $900 + $100 tip = $1000 captured.
    const service = serviceCapturedCents({ metadata: { tipCents: 10000 } }, {}, "full", 100000);
    expect(service).toBe(90000);
    const r = reconcilePayment({ type: "full", capturedCents: service, expectedOwedCents: 100000, totalCents: 100000 });
    expect(r.covered).toBe(false); // the tip no longer masks the $100 shortfall
    expect(r.shortfallCents).toBe(10000);
  });

  it("no tip → captured passes through unchanged", () => {
    expect(serviceCapturedCents({ metadata: {} }, { tipAmount: 0 }, "full", 100000)).toBe(100000);
  });

  it("clamps to 0 if the tip somehow exceeds the capture", () => {
    expect(serviceCapturedCents({ metadata: { tipCents: 5000 } }, {}, "deposit", 3000)).toBe(0);
  });
});
