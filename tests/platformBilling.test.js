import { describe, it, expect, vi, beforeEach } from "vitest";

// Drive the Stripe + cache behavior from a mutable store.
const store = {
  cache: undefined,              // _platformBilling/current data (undefined = missing)
  cacheWrites: [],
  stripeThrows: false,
  subs: { active: [], past_due: [] },
  paidInvoices: [],
  openInvoices: [],
  appFees: [],
  appFeesThrow: false,
};

function paginated(data) {
  return async () => ({ data, has_more: false });
}

vi.mock("@/lib/stripe", () => ({
  stripe: {
    subscriptions: { list: async (p) => { if (store.stripeThrows) throw new Error("stripe down"); return { data: store.subs[p.status] || [], has_more: false }; } },
    invoices: { list: async (p) => { if (store.stripeThrows) throw new Error("stripe down"); return { data: p.status === "paid" ? store.paidInvoices : store.openInvoices, has_more: false }; } },
    applicationFees: { list: async () => { if (store.appFeesThrow) throw new Error("no connect"); return { data: store.appFees, has_more: false }; } },
  },
}));

vi.mock("@/lib/firebase-admin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: store.cache !== undefined, data: () => store.cache }),
        set: async (payload) => { store.cacheWrites.push(payload); store.cache = { ...(store.cache || {}), ...payload }; },
      }),
    }),
  },
}));

import { getVerifiedBilling, BILLING_STATUS, __testing } from "@/lib/platformBilling";

beforeEach(() => {
  store.cache = undefined; store.cacheWrites = [];
  store.stripeThrows = false; store.appFeesThrow = false;
  store.subs = { active: [], past_due: [] };
  store.paidInvoices = []; store.openInvoices = []; store.appFees = [];
  delete process.env.STRIPE_SECRET_KEY;
});

describe("monthlyEquivCents normalization", () => {
  it("passes monthly through and converts yearly to monthly-equivalent", () => {
    expect(__testing.monthlyEquivCents({ unit_amount: 3900, recurring: { interval: "month", interval_count: 1 } })).toBe(3900);
    expect(__testing.monthlyEquivCents({ unit_amount: 46800, recurring: { interval: "year", interval_count: 1 } })).toBe(3900);
    expect(__testing.monthlyEquivCents({ unit_amount: 3900, recurring: { interval: "month" } }, 3)).toBe(11700);
    expect(__testing.monthlyEquivCents(null)).toBe(0);
    expect(__testing.monthlyEquivCents({ unit_amount: 1000 })).toBe(0); // no recurring
  });
});

describe("degradation contract — never substitute estimate for actual", () => {
  it("no key + no cache → unavailable with null figures", async () => {
    const res = await getVerifiedBilling();
    expect(res.status).toBe(BILLING_STATUS.UNAVAILABLE);
    expect(res.figures).toBe(null);
    expect(res.stale).toBe(true);
  });

  it("no key + prior cache → stale, serves cached figures with original verifiedAt", async () => {
    store.cache = { verifiedAt: "2026-01-01T00:00:00Z", figures: { mrrCents: 12345 } };
    const res = await getVerifiedBilling();
    expect(res.status).toBe(BILLING_STATUS.STALE);
    expect(res.stale).toBe(true);
    expect(res.verifiedAt).toBe("2026-01-01T00:00:00Z");
    expect(res.figures.mrrCents).toBe(12345);
    // It must NOT have recomputed / overwritten the cache.
    expect(store.cacheWrites).toEqual([]);
  });

  it("key present + Stripe reachable → verified, computes figures and writes cache", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    store.subs.active = [{ items: { data: [{ price: { unit_amount: 3900, recurring: { interval: "month" } }, quantity: 1 }] } }];
    store.paidInvoices = [{ amount_paid: 5000 }, { amount_paid: 2500 }];
    store.openInvoices = [{ amount_due: 1000, amount_remaining: 1000, due_date: 1 /* past */ }];
    store.appFees = [{ amount: 300 }];
    const res = await getVerifiedBilling();
    expect(res.status).toBe(BILLING_STATUS.VERIFIED);
    expect(res.stale).toBe(false);
    expect(res.figures.mrrCents).toBe(3900);
    expect(res.figures.arrCents).toBe(46800);
    expect(res.figures.collectedCents).toBe(7500);
    expect(res.figures.outstandingCents).toBe(1000);
    expect(res.figures.pastDueInvoiceCents).toBe(1000);
    expect(res.figures.feeRevenueCents).toBe(300);
    expect(res.verifiedAt).toBeTruthy();
    expect(store.cacheWrites.length).toBe(1);
  });

  it("key present but Stripe throws + prior cache → stale with cached figures", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    store.cache = { verifiedAt: "2026-02-02T00:00:00Z", figures: { mrrCents: 999 } };
    store.stripeThrows = true;
    const res = await getVerifiedBilling();
    expect(res.status).toBe(BILLING_STATUS.STALE);
    expect(res.figures.mrrCents).toBe(999);
    expect(res.verifiedAt).toBe("2026-02-02T00:00:00Z");
  });

  it("application fees unavailable (Connect off) → feeRevenue null, not 0", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    store.appFeesThrow = true;
    const res = await getVerifiedBilling();
    expect(res.status).toBe(BILLING_STATUS.VERIFIED);
    expect(res.figures.feeRevenueAvailable).toBe(false);
    expect(res.figures.feeRevenueCents).toBe(null);
  });
});
