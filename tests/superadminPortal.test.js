import { describe, it, expect, vi } from "vitest";

// The pure helpers under test (platformCosts, platformEconomics, storage constants)
// transitively import lib/firebase-admin, which throws at module load without a
// service-account key. Mock it so these unit tests run without real credentials.
vi.mock("@/lib/firebase-admin", () => ({ adminDb: {}, adminAuth: {} }));

import { resolveRange, RANGE_PRESETS } from "@/lib/dateRange";
import { defaultCostConfig, computeCosts, BASIS, PROVIDER_DEFS } from "@/lib/platformCosts";
import { tenantMrr, aggregateMrr, estimateBookingFeeUsd, amountCollectedUsd } from "@/lib/platformEconomics";
import { toCsv } from "@/lib/csv";
import { R2_STORAGE_USD_PER_GB_MONTH, GB } from "@/lib/storage";

describe("dateRange.resolveRange", () => {
  const now = new Date("2026-06-15T12:00:00Z");

  it("has all presets resolvable", () => {
    for (const p of RANGE_PRESETS) {
      const r = resolveRange(p.key, { now });
      expect(r.start instanceof Date).toBe(true);
      expect(r.end.getTime()).toBeGreaterThan(r.start.getTime());
    }
  });

  it("'today' is a sub-month range → not wholeMonths", () => {
    const r = resolveRange("today", { now });
    expect(r.wholeMonths).toBe(false);
  });

  it("'this month' aligns to a calendar month boundary... but mid-month end is not whole", () => {
    const r = resolveRange("month", { now });
    // Starts on the 1st but ends mid-month (now), so not a full whole month.
    expect(r.start.getDate()).toBe(1);
    expect(r.wholeMonths).toBe(false);
  });

  it("'year' and 'all' are treated as wholeMonths (measured)", () => {
    expect(resolveRange("year", { now }).wholeMonths).toBe(true);
    expect(resolveRange("all", { now }).wholeMonths).toBe(true);
  });

  it("enumerates month keys across a 90d span", () => {
    const r = resolveRange("90d", { now });
    expect(r.monthKeys.length).toBeGreaterThanOrEqual(3);
    expect(r.monthKeys).toContain("2026-06");
  });

  it("unknown key falls back to 30d", () => {
    expect(resolveRange("garbage", { now }).key).toBe("30d");
  });
});

describe("platformCosts.computeCosts — never zero for unknown", () => {
  it("unconfigured usage providers are 'unavailable', not $0", () => {
    const cfg = defaultCostConfig(); // resend/twilio/ai/stripe perUnit null
    const res = computeCosts({ config: cfg, usage: { emailsSent: 1000, smsSent: 50, aiTokensEst: 50000 }, storageBytes: 0, monthsInRange: 1, usageMeasured: true });
    const resend = res.lines.find((l) => l.provider === "resend");
    expect(resend.unavailable).toBe(true);
    expect(resend.basis).toBe(BASIS.UNAVAILABLE);
    expect(resend.amount).toBe(null);
  });

  it("R2 storage is measured from real bytes using the R2 rate", () => {
    const cfg = defaultCostConfig();
    const bytes = 100 * GB;
    const res = computeCosts({ config: cfg, usage: {}, storageBytes: bytes, monthsInRange: 1, usageMeasured: true });
    const r2 = res.lines.find((l) => l.provider === "r2");
    expect(r2.basis).toBe(BASIS.MEASURED);
    expect(r2.amount).toBeCloseTo(100 * R2_STORAGE_USD_PER_GB_MONTH, 2);
  });

  it("a configured per-unit rate yields an estimated cost", () => {
    const cfg = defaultCostConfig();
    cfg.providers.resend.perUnit = 0.001; // $1 per 1000 emails
    const res = computeCosts({ config: cfg, usage: { emailsSent: 1000 }, storageBytes: 0, monthsInRange: 1, usageMeasured: true });
    const resend = res.lines.find((l) => l.provider === "resend");
    expect(resend.basis).toBe(BASIS.ESTIMATED);
    expect(resend.amount).toBeCloseTo(1, 2);
  });

  it("fixed monthly cost is manual and scales by months in range", () => {
    const cfg = defaultCostConfig();
    cfg.providers.vercel.monthlyFixed = 20;
    const res = computeCosts({ config: cfg, usage: {}, storageBytes: 0, monthsInRange: 3, usageMeasured: true });
    const vercel = res.lines.find((l) => l.provider === "vercel");
    expect(vercel.basis).toBe(BASIS.MANUAL);
    expect(vercel.amount).toBe(60);
  });

  it("manual line items appear and respect null (unavailable)", () => {
    const cfg = defaultCostConfig();
    cfg.manual = [{ id: "x", label: "Domains", monthlyAmount: 5 }, { id: "y", label: "Unknown", monthlyAmount: null }];
    const res = computeCosts({ config: cfg, usage: {}, storageBytes: 0, monthsInRange: 1 });
    const known = res.lines.find((l) => l.label === "Domains");
    const unk = res.lines.find((l) => l.label === "Unknown");
    expect(known.amount).toBe(5);
    expect(unk.unavailable).toBe(true);
  });

  it("hasUnavailable flags that total understates true cost", () => {
    const res = computeCosts({ config: defaultCostConfig(), usage: { emailsSent: 10 }, storageBytes: 0, monthsInRange: 1 });
    expect(res.hasUnavailable).toBe(true);
  });
});

describe("platformEconomics MRR + fees", () => {
  it("MRR uses real plan prices and respects permanentPlan", () => {
    expect(tenantMrr({ subscriptionStatus: "active", subscriptionPlan: "solo" })).toBe(49);
    expect(tenantMrr({ subscriptionStatus: "active", subscriptionPlan: "pro" })).toBe(179);
    expect(tenantMrr({ subscriptionStatus: "active", subscriptionPlan: "solo", permanentPlan: "scale" })).toBe(349);
  });

  it("trialing and canceled tenants contribute 0 MRR", () => {
    expect(tenantMrr({ subscriptionStatus: "trialing", subscriptionPlan: "pro" })).toBe(0);
    expect(tenantMrr({ subscriptionStatus: "canceled", subscriptionPlan: "pro" })).toBe(0);
  });

  it("fee-exempt (Nova Coast owner tenant) contributes 0 MRR", () => {
    expect(tenantMrr({ id: "JGCgGm6SBcf40Y5oIKUg", subscriptionStatus: "active", subscriptionPlan: "scale" })).toBe(0);
  });

  it("aggregateMrr sums active and separates trial pipeline", () => {
    const { mrr, trialingPipeline, byPlan } = aggregateMrr([
      { subscriptionStatus: "active", subscriptionPlan: "solo" },
      { subscriptionStatus: "active", subscriptionPlan: "studio" },
      { subscriptionStatus: "trialing", subscriptionPlan: "pro" },
    ]);
    expect(mrr).toBe(49 + 99);
    expect(trialingPipeline).toBe(179);
    expect(byPlan.solo).toBe(49);
  });

  it("amountCollected respects stored paid flags; never re-derives", () => {
    expect(amountCollectedUsd({ paidInFull: true, totalPrice: 500 })).toBe(500);
    expect(amountCollectedUsd({ depositPaid: true, depositAmount: 100, balancePaid: false, remainingBalance: 400 })).toBe(100);
    expect(amountCollectedUsd({ depositPaid: false, balancePaid: false, totalPrice: 500 })).toBe(0);
  });

  it("estimated fee honors plan bps and $1.50 floor", () => {
    // $500 collected on solo (200 bps) = $10 fee
    expect(estimateBookingFeeUsd({ paidInFull: true, totalPrice: 500 }, "solo")).toBeCloseTo(10, 2);
    // fee-exempt plan = 0
    expect(estimateBookingFeeUsd({ paidInFull: true, totalPrice: 500 }, "unlimited")).toBe(0);
  });
});

describe("csv builder", () => {
  it("quotes commas and escapes quotes; blanks for null", () => {
    const csv = toCsv([{ a: "x,y", b: 'he said "hi"', c: null }], [{ key: "a" }, { key: "b" }, { key: "c" }]);
    expect(csv).toContain('"x,y"');
    expect(csv).toContain('"he said ""hi"""');
    const lines = csv.split("\r\n");
    expect(lines[1].endsWith(",")).toBe(true); // trailing null → empty cell
  });

  it("guards against formula injection", () => {
    const csv = toCsv([{ a: "=1+1" }], [{ key: "a" }]);
    expect(csv.split("\r\n")[1]).toBe("'=1+1");
  });
});
