import { describe, it, expect } from "vitest";
import { collectedCentsFromActivity, reconcileOutstanding } from "@/lib/collectedFromLedger";

describe("collectedCentsFromActivity", () => {
  it("returns hasLedger:false with no payment entries", () => {
    const r = collectedCentsFromActivity([
      { type: "status", status: "confirmed" },
      { type: "sent", title: "Invoice emailed" },
    ]);
    expect(r.hasLedger).toBe(false);
    expect(r.collectedCents).toBe(0);
  });

  it("sums a succeeded deposit net of tip", () => {
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "deposit", grossCents: 22000, tipCents: 2000, status: "succeeded" },
    ]);
    expect(r.hasLedger).toBe(true);
    expect(r.collectedCents).toBe(20000);
  });

  it("sums deposit + balance captures", () => {
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "deposit", grossCents: 20000, tipCents: 0, status: "succeeded" },
      { type: "payment", paymentType: "balance", grossCents: 27500, tipCents: 0, status: "succeeded" },
    ]);
    expect(r.collectedCents).toBe(47500);
  });

  it("captures a partial deposit (stale link) as the actual lower amount", () => {
    // booking expected $237.50 deposit but the stale link only captured $200
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "deposit", grossCents: 20000, tipCents: 0, status: "succeeded" },
    ]);
    expect(r.collectedCents).toBe(20000);
  });

  it("ignores failed and blocked attempts", () => {
    const r = collectedCentsFromActivity([
      { type: "payment_failed", paymentType: "failed", grossCents: 20000 },
      { type: "payment", paymentType: "blocked", grossCents: 20000 },
      { type: "payment", paymentType: "deposit", grossCents: 15000, tipCents: 0, status: "succeeded" },
    ]);
    expect(r.collectedCents).toBe(15000);
  });

  it("ignores non-succeeded status", () => {
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "deposit", grossCents: 20000, status: "pending" },
    ]);
    expect(r.hasLedger).toBe(false);
    expect(r.collectedCents).toBe(0);
  });

  it("subtracts refunds", () => {
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "full", grossCents: 50000, tipCents: 0, status: "succeeded" },
      { type: "refund", paymentType: "refund", grossCents: 10000 },
    ]);
    expect(r.collectedCents).toBe(40000);
  });

  it("skips synthesized entries that carry no grossCents", () => {
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "deposit", synthesized: true, grossCents: null },
    ]);
    expect(r.hasLedger).toBe(false);
    expect(r.collectedCents).toBe(0);
  });

  it("never goes negative when refunds exceed captures", () => {
    const r = collectedCentsFromActivity([
      { type: "payment", paymentType: "deposit", grossCents: 10000, status: "succeeded" },
      { type: "refund", paymentType: "refund", grossCents: 15000 },
    ]);
    expect(r.collectedCents).toBe(0);
  });
});

describe("reconcileOutstanding", () => {
  it("uses the ledger-accurate remaining when a partial was captured (never under-asks)", () => {
    // $475 total, stored remaining wrongly says $237.50 (expected deposit),
    // but the ledger shows only $200 collected -> true remaining is $275.
    const r = reconcileOutstanding({
      totalCents: 47500,
      storedRemainingCents: 23750,
      ledgerCollectedCents: 20000,
    });
    expect(r.usedLedger).toBe(true);
    expect(r.outstandingCents).toBe(27500);
    expect(r.collectedCents).toBe(20000);
  });

  it("falls back to the stored remaining when no ledger and no offline amount", () => {
    const r = reconcileOutstanding({
      totalCents: 47500,
      storedRemainingCents: 23750,
      ledgerCollectedCents: null,
    });
    expect(r.usedLedger).toBe(false);
    expect(r.outstandingCents).toBe(23750);
  });

  it("applies a promo discount to the net total", () => {
    const r = reconcileOutstanding({
      totalCents: 50000,
      promoCents: 5000,
      storedRemainingCents: 45000,
      ledgerCollectedCents: 0,
    });
    // net 45000, collected 0 -> outstanding 45000
    expect(r.outstandingCents).toBe(45000);
  });

  it("uses the larger of ledger and offline collected", () => {
    const r = reconcileOutstanding({
      totalCents: 47500,
      storedRemainingCents: 0,
      offlineCollectedCents: 30000,
      ledgerCollectedCents: 20000,
    });
    expect(r.collectedCents).toBe(30000);
    expect(r.outstandingCents).toBe(17500);
  });

  it("returns zero outstanding when fully collected and stored balance is cleared", () => {
    // Settlement resets remainingBalance to 0, so a genuinely fully-paid booking
    // reconciles to 0 and the call-site guards (balancePaid/paidInFull) never
    // reach the charge.
    const r = reconcileOutstanding({
      totalCents: 47500,
      storedRemainingCents: 0,
      ledgerCollectedCents: 47500,
    });
    expect(r.outstandingCents).toBe(0);
  });

  it("charges a tenant-raised balance the ledger can't explain (never under-asks)", () => {
    // Booking was settled ($475 collected) then a $334 service was added. The
    // increase was written to remainingBalance but not to totalPrice, so the
    // ledger-accurate remaining is ~$0. The client is SHOWN $334 on the gallery,
    // so the charge must collect $334 — not refuse as "balance too low".
    const r = reconcileOutstanding({
      totalCents: 47500,
      storedRemainingCents: 33400,
      ledgerCollectedCents: 47500,
    });
    expect(r.usedLedger).toBe(true);
    expect(r.accurateRemainingCents).toBe(0); // ledger figure preserved for drift display
    expect(r.outstandingCents).toBe(33400);   // but we charge what the client is shown
  });

  it("reconciles from offline amount even with no ledger", () => {
    const r = reconcileOutstanding({
      totalCents: 47500,
      storedRemainingCents: 23750,
      offlineCollectedCents: 20000,
      ledgerCollectedCents: null,
    });
    expect(r.usedLedger).toBe(true);
    expect(r.outstandingCents).toBe(27500);
  });
});
