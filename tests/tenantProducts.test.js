import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  PLATFORM_KEY,
  productAccountFor,
  accountKey,
  requestOptionsFor,
  getStripeRef,
  setStripeRef,
  stripeInterval,
  syncRetainerProduct,
  archiveRetainerProduct,
} from "@/lib/tenantProducts";

// ─────────────────────────────────────────────────────────────────────────────
// Account-scoped retainer product/price sync (audit §2/§3).
//
// Retainer products must live on the SAME Stripe account the tenant's client
// payments route to: a DIRECT-enabled tenant's own connected account, otherwise
// the KyoriaOS platform account. Historical flat ids (stripeProductId/PriceId)
// are preserved as the PLATFORM ref. Sync is idempotent (updates in place; never
// a duplicate product per account). Archive never deletes.
// ─────────────────────────────────────────────────────────────────────────────

const ENABLED = { STRIPE_DIRECT_CHARGES_ENABLED: "1" };
let prevFlag;
beforeEach(() => { prevFlag = process.env.STRIPE_DIRECT_CHARGES_ENABLED; });
afterEach(() => {
  if (prevFlag === undefined) delete process.env.STRIPE_DIRECT_CHARGES_ENABLED;
  else process.env.STRIPE_DIRECT_CHARGES_ENABLED = prevFlag;
});

const directTenant = () => ({
  paymentMigration: { state: "direct_enabled", directAccountId: "acct_DIRECT", directAccountVerified: true },
});

describe("productAccountFor — products follow the money", () => {
  it("returns null (platform) for a legacy tenant", () => {
    delete process.env.STRIPE_DIRECT_CHARGES_ENABLED;
    expect(productAccountFor({ paymentMigration: { state: "legacy" } })).toBeNull();
    expect(productAccountFor({})).toBeNull();
  });

  it("returns the connected account id for a direct-enabled tenant (flag on)", () => {
    process.env.STRIPE_DIRECT_CHARGES_ENABLED = "1";
    expect(productAccountFor(directTenant())).toBe("acct_DIRECT");
  });

  it("falls back to platform when the global flag is OFF even if state is direct_enabled", () => {
    delete process.env.STRIPE_DIRECT_CHARGES_ENABLED;
    expect(productAccountFor(directTenant())).toBeNull();
  });

  it("falls back to platform when the direct account is not yet verified", () => {
    process.env.STRIPE_DIRECT_CHARGES_ENABLED = "1";
    expect(productAccountFor({
      paymentMigration: { state: "direct_enabled", directAccountId: "acct_DIRECT", directAccountVerified: false },
    })).toBeNull();
  });
});

describe("accountKey / requestOptionsFor", () => {
  it("maps null account to the platform key and no request option", () => {
    expect(accountKey(null)).toBe(PLATFORM_KEY);
    expect(requestOptionsFor(null)).toEqual({});
  });
  it("maps a connected account to its id and the stripeAccount option", () => {
    expect(accountKey("acct_X")).toBe("acct_X");
    expect(requestOptionsFor("acct_X")).toEqual({ stripeAccount: "acct_X" });
  });
});

describe("getStripeRef / setStripeRef — account-scoped mapping with legacy fallback", () => {
  it("reads the legacy flat fields as the PLATFORM ref when stripeRefs is absent", () => {
    const item = { stripeProductId: "prod_OLD", stripePriceId: "price_OLD" };
    expect(getStripeRef(item, null)).toEqual({ productId: "prod_OLD", priceId: "price_OLD" });
  });

  it("returns null for a connected account that has no ref yet", () => {
    const item = { stripeProductId: "prod_OLD", stripePriceId: "price_OLD" };
    expect(getStripeRef(item, "acct_DIRECT")).toBeNull();
  });

  it("roundtrips a platform ref and mirrors it to the legacy flat fields", () => {
    const item = {};
    setStripeRef(item, null, { productId: "prod_P", priceId: "price_P" });
    expect(item.stripeRefs[PLATFORM_KEY]).toEqual({ productId: "prod_P", priceId: "price_P" });
    expect(item.stripeProductId).toBe("prod_P"); // mirrored for older readers
    expect(item.stripePriceId).toBe("price_P");
    expect(getStripeRef(item, null)).toEqual({ productId: "prod_P", priceId: "price_P" });
  });

  it("stores a connected-account ref WITHOUT touching the legacy flat fields", () => {
    const item = { stripeProductId: "prod_PLAT", stripePriceId: "price_PLAT" };
    setStripeRef(item, "acct_DIRECT", { productId: "prod_D", priceId: "price_D" });
    expect(item.stripeRefs["acct_DIRECT"]).toEqual({ productId: "prod_D", priceId: "price_D" });
    // Platform (legacy flat) ref untouched — both mappings coexist.
    expect(item.stripeProductId).toBe("prod_PLAT");
    expect(getStripeRef(item, null)).toEqual({ productId: "prod_PLAT", priceId: "price_PLAT" });
    expect(getStripeRef(item, "acct_DIRECT")).toEqual({ productId: "prod_D", priceId: "price_D" });
  });
});

describe("stripeInterval", () => {
  it("maps billing intervals to Stripe recurring config", () => {
    expect(stripeInterval("year")).toEqual({ interval: "year", interval_count: 1 });
    expect(stripeInterval("quarter")).toEqual({ interval: "month", interval_count: 3 });
    expect(stripeInterval("month")).toEqual({ interval: "month", interval_count: 1 });
    expect(stripeInterval(undefined)).toEqual({ interval: "month", interval_count: 1 });
  });
});

// A minimal Stripe fake that records calls and returns deterministic ids.
function fakeStripe() {
  const calls = { productsCreate: [], productsUpdate: [], pricesCreate: [], pricesUpdate: [] };
  let pc = 0, prc = 0;
  return {
    calls,
    products: {
      create: async (body, opts) => { calls.productsCreate.push({ body, opts }); return { id: `prod_NEW${++pc}` }; },
      update: async (id, body, opts) => { calls.productsUpdate.push({ id, body, opts }); return { id }; },
    },
    prices: {
      create: async (body, opts) => { calls.pricesCreate.push({ body, opts }); return { id: `price_NEW${++prc}` }; },
      update: async (id, body, opts) => { calls.pricesUpdate.push({ id, body, opts }); return { id }; },
    },
  };
}

describe("syncRetainerProduct — idempotent create/update", () => {
  it("creates a product + price on the PLATFORM for a legacy tenant", async () => {
    delete process.env.STRIPE_DIRECT_CHARGES_ENABLED;
    const stripe = fakeStripe();
    const item = { id: "r1", name: "Monthly Retainer", price: 500, billingInterval: "month" };
    const res = await syncRetainerProduct({ stripe, tenant: {}, item, existing: {}, tenantId: "t1" });

    expect(res.accountId).toBeNull();
    expect(res.created).toBe(true);
    expect(res.updatedPrice).toBe(true);
    // No stripeAccount option → platform.
    expect(stripe.calls.productsCreate[0].opts).toEqual({});
    expect(stripe.calls.pricesCreate[0].body.unit_amount).toBe(50000);
    expect(stripe.calls.pricesCreate[0].body.recurring).toEqual({ interval: "month", interval_count: 1 });
    // Refs written + mirrored to legacy flat fields.
    expect(item.stripeRefs[PLATFORM_KEY].productId).toBe("prod_NEW1");
    expect(item.stripeProductId).toBe("prod_NEW1");
  });

  it("creates on the CONNECTED account for a direct-enabled tenant", async () => {
    process.env.STRIPE_DIRECT_CHARGES_ENABLED = "1";
    const stripe = fakeStripe();
    const item = { id: "r1", name: "Retainer", price: 300, billingInterval: "month" };
    const res = await syncRetainerProduct({ stripe, tenant: directTenant(), item, existing: {}, tenantId: "t1" });

    expect(res.accountId).toBe("acct_DIRECT");
    expect(stripe.calls.productsCreate[0].opts).toEqual({ stripeAccount: "acct_DIRECT" });
    expect(stripe.calls.pricesCreate[0].opts).toEqual({ stripeAccount: "acct_DIRECT" });
    expect(item.stripeRefs["acct_DIRECT"].productId).toBe("prod_NEW1");
    // Connected-account sync must NOT mirror into legacy flat platform fields.
    expect(item.stripeProductId).toBeUndefined();
  });

  it("is idempotent — updates in place and does NOT create a new price when nothing changed", async () => {
    delete process.env.STRIPE_DIRECT_CHARGES_ENABLED;
    const stripe = fakeStripe();
    const existing = { price: 500, billingInterval: "month", stripeProductId: "prod_OLD", stripePriceId: "price_OLD" };
    const item = { id: "r1", name: "Renamed Retainer", price: 500, billingInterval: "month" };
    const res = await syncRetainerProduct({ stripe, tenant: {}, item, existing, tenantId: "t1" });

    expect(res.created).toBe(false);
    expect(res.updatedPrice).toBe(false);
    expect(stripe.calls.productsCreate).toHaveLength(0);     // no duplicate product
    expect(stripe.calls.productsUpdate[0].id).toBe("prod_OLD"); // name updated in place
    expect(stripe.calls.pricesCreate).toHaveLength(0);       // price preserved
    expect(item.stripeRefs[PLATFORM_KEY].priceId).toBe("price_OLD");
  });

  it("archives the old price and creates a new one when the price changes", async () => {
    delete process.env.STRIPE_DIRECT_CHARGES_ENABLED;
    const stripe = fakeStripe();
    const existing = { price: 500, billingInterval: "month", stripeProductId: "prod_OLD", stripePriceId: "price_OLD" };
    const item = { id: "r1", name: "Retainer", price: 750, billingInterval: "month" };
    const res = await syncRetainerProduct({ stripe, tenant: {}, item, existing, tenantId: "t1" });

    expect(res.updatedPrice).toBe(true);
    expect(stripe.calls.pricesUpdate[0]).toMatchObject({ id: "price_OLD", body: { active: false } });
    expect(stripe.calls.pricesCreate[0].body.unit_amount).toBe(75000);
    expect(item.stripeRefs[PLATFORM_KEY].priceId).toBe("price_NEW1");
    expect(item.stripeRefs[PLATFORM_KEY].productId).toBe("prod_OLD"); // product preserved
  });
});

describe("archiveRetainerProduct — archives everywhere, never deletes", () => {
  it("deactivates price + product across every account ref (connected + platform)", async () => {
    const stripe = fakeStripe();
    const item = {
      stripeProductId: "prod_PLAT", stripePriceId: "price_PLAT",
      stripeRefs: { "acct_DIRECT": { productId: "prod_D", priceId: "price_D" } },
    };
    await archiveRetainerProduct({ stripe, item });

    // Platform (from legacy flat) archived with no stripeAccount option…
    const platProd = stripe.calls.productsUpdate.find((c) => c.id === "prod_PLAT");
    expect(platProd.opts).toEqual({});
    expect(platProd.body).toEqual({ active: false });
    // …connected account archived with its stripeAccount option.
    const dirProd = stripe.calls.productsUpdate.find((c) => c.id === "prod_D");
    expect(dirProd.opts).toEqual({ stripeAccount: "acct_DIRECT" });
    // Prices deactivated too — never deleted.
    expect(stripe.calls.pricesUpdate.map((c) => c.id).sort()).toEqual(["price_D", "price_PLAT"]);
  });
});
