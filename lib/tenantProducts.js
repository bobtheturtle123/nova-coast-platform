// ─────────────────────────────────────────────────────────────────────────────
// TENANT-AWARE STRIPE PRODUCT / PRICE SYNC  (audit §2/§3)
// ─────────────────────────────────────────────────────────────────────────────
// Retainer products/prices must live on the SAME Stripe account that the
// tenant's client payments route to:
//   • A tenant on DIRECT charges → their own connected account.
//   • A tenant on LEGACY (platform) charges → the KyoriaOS platform account.
// KyoriaOS's OWN SaaS plan products are created elsewhere and are never touched
// here — they always stay on the platform.
//
// Design goals enforced here:
//   • Account-scoped mappings: item.stripeRefs = { "<acct_id>|platform": {productId,priceId} }.
//   • Historical IDs preserved: legacy flat item.stripeProductId/stripePriceId are
//     treated as the PLATFORM ref and mirrored back, so nothing created before
//     this change is lost or orphaned.
//   • Idempotent: an existing ref for the resolved account is UPDATED in place —
//     we never create a duplicate product/price for an account we already synced.
//
// This module performs the account resolution + mapping (pure, unit-tested) and
// a thin Stripe sync wrapper. It never deletes/migrates existing live resources.

import { tenantUsesDirectForNewBookings, normalizePaymentMigration } from "@/lib/paymentArchitecture";

export const PLATFORM_KEY = "platform";

// Which Stripe account a tenant's retainer products belong on.
// Returns the connected account id for direct-enabled tenants, else null (= platform).
// Uses the SAME routing predicate as new bookings so products follow the money.
export function productAccountFor(tenant) {
  if (tenantUsesDirectForNewBookings(tenant)) {
    const m = normalizePaymentMigration(tenant?.paymentMigration);
    if (m.directAccountId) return m.directAccountId;
  }
  return null;
}

export function accountKey(accountId) {
  return accountId || PLATFORM_KEY;
}

// Stripe request options for the resolved account. Platform = no option.
export function requestOptionsFor(accountId) {
  return accountId ? { stripeAccount: accountId } : {};
}

// Read the existing ref for an account, falling back to legacy flat fields for
// the platform account (those were always platform-scoped historically).
export function getStripeRef(item, accountId) {
  const key = accountKey(accountId);
  const refs = (item && item.stripeRefs) || {};
  if (refs[key] && refs[key].productId) return { ...refs[key] };
  if (key === PLATFORM_KEY && item && item.stripeProductId) {
    return { productId: item.stripeProductId, priceId: item.stripePriceId || null };
  }
  return null;
}

// Write an account-scoped ref back onto the item. Mutates and returns the item.
// Mirrors the PLATFORM ref to the legacy flat fields so older readers keep working
// and historical IDs are preserved; connected-account refs live only in stripeRefs.
export function setStripeRef(item, accountId, ref) {
  const key = accountKey(accountId);
  const next = { ...(item.stripeRefs || {}), [key]: { productId: ref.productId, priceId: ref.priceId || null } };
  item.stripeRefs = next;
  if (key === PLATFORM_KEY) {
    item.stripeProductId = ref.productId;
    item.stripePriceId = ref.priceId || null;
  }
  return item;
}

export function stripeInterval(billingInterval) {
  if (billingInterval === "year") return { interval: "year", interval_count: 1 };
  if (billingInterval === "quarter") return { interval: "month", interval_count: 3 };
  return { interval: "month", interval_count: 1 };
}

/**
 * Idempotently sync a retainer product + recurring price for a tenant onto the
 * account its payments route to. Mutates `item` with the resolved refs.
 *
 * @param stripe   Stripe client
 * @param tenant   server-loaded tenant doc (for account resolution)
 * @param item     the sanitized product item (mutated in place)
 * @param existing previously-stored doc data (for idempotency / price-change diff)
 * @param tenantId for metadata
 * @returns { accountId, created, updatedPrice }
 */
export async function syncRetainerProduct({ stripe, tenant, item, existing = {}, tenantId }) {
  const accountId = productAccountFor(tenant);
  const reqOpts = requestOptionsFor(accountId);
  // Seed refs from the stored doc so we don't lose prior account mappings.
  if (existing.stripeRefs && !item.stripeRefs) item.stripeRefs = { ...existing.stripeRefs };
  if (!item.stripeRefs && existing.stripeProductId) {
    item.stripeRefs = { [PLATFORM_KEY]: { productId: existing.stripeProductId, priceId: existing.stripePriceId || null } };
  }

  const ref = getStripeRef(item, accountId);
  const metadata = { tenantId, productId: item.id, account: accountKey(accountId) };

  let productId = ref && ref.productId;
  let priceId = ref && ref.priceId;
  let created = false;
  let updatedPrice = false;

  if (productId) {
    // Idempotent update — never create a second product for this account.
    await stripe.products.update(productId, { name: item.name, description: item.description || "" }, reqOpts);
  } else {
    const product = await stripe.products.create({ name: item.name, description: item.description || undefined, metadata }, reqOpts);
    productId = product.id;
    created = true;
  }

  const priceChanged = item.price !== existing.price || item.billingInterval !== existing.billingInterval;
  if (!priceId || priceChanged) {
    if (priceId && priceChanged) {
      try { await stripe.prices.update(priceId, { active: false }, reqOpts); } catch { /* already inactive */ }
    }
    const { interval, interval_count } = stripeInterval(item.billingInterval);
    const price = await stripe.prices.create({
      product: productId,
      unit_amount: Math.round((Number(item.price) || 0) * 100),
      currency: "usd",
      recurring: { interval, interval_count },
      metadata,
    }, reqOpts);
    priceId = price.id;
    updatedPrice = true;
  }

  setStripeRef(item, accountId, { productId, priceId });
  return { accountId, created, updatedPrice };
}

/**
 * Archive every account-scoped product/price mapping for an item (on delete).
 * Archives on the account each ref was created on; never deletes.
 */
export async function archiveRetainerProduct({ stripe, item }) {
  const refs = { ...((item && item.stripeRefs) || {}) };
  // Fold legacy flat fields into the platform ref if not already present.
  if (item && item.stripeProductId && !refs[PLATFORM_KEY]) {
    refs[PLATFORM_KEY] = { productId: item.stripeProductId, priceId: item.stripePriceId || null };
  }
  for (const [key, ref] of Object.entries(refs)) {
    if (!ref || !ref.productId) continue;
    const reqOpts = key === PLATFORM_KEY ? {} : { stripeAccount: key };
    try { if (ref.priceId) await stripe.prices.update(ref.priceId, { active: false }, reqOpts); } catch { /* noop */ }
    try { await stripe.products.update(ref.productId, { active: false }, reqOpts); } catch { /* noop */ }
  }
}
