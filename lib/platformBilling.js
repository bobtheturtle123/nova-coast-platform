// Verified platform billing — figures computed from REAL Stripe records, never
// from assigned plan prices. This is the authoritative "actuals" source; the
// plan-based numbers in lib/platformEconomics are ESTIMATES and are kept
// strictly separate (see the billing route, which shows them side by side).
//
// DEGRADATION CONTRACT (critical):
//   • When the Stripe secret key is present and reachable, we compute live and
//     persist a cache doc `_platformBilling/current` with a verifiedAt stamp.
//   • When the key is absent (e.g. a preview deployment without the live key) or
//     Stripe is unreachable, we return the LAST-VERIFIED cache flagged `stale`
//     with its original verifiedAt — or `unavailable` if we have never verified.
//   • We NEVER substitute an estimate for an actual. A missing actual stays
//     missing (null) and is labeled as such.
//
// All money is handled in integer cents internally; the route formats to USD.

import { stripe } from "@/lib/stripe";
import { adminDb } from "@/lib/firebase-admin";

const CACHE_COLLECTION = "_platformBilling";
const CACHE_DOC = "current";

export const BILLING_STATUS = {
  VERIFIED: "verified",     // freshly computed from Stripe this request
  STALE: "stale",           // served from cache; Stripe not reachable now
  UNAVAILABLE: "unavailable", // never verified and cannot verify now
};

function stripeKeyPresent() {
  return !!(process.env.STRIPE_SECRET_KEY && String(process.env.STRIPE_SECRET_KEY).trim());
}

// Normalize a Stripe recurring price to a MONTHLY-equivalent amount in cents.
function monthlyEquivCents(price, quantity = 1) {
  if (!price || !price.recurring) return 0;
  const unit = Number(price.unit_amount || 0) * (Number(quantity) || 1);
  const { interval, interval_count = 1 } = price.recurring;
  const n = Number(interval_count) || 1;
  if (interval === "year") return Math.round(unit / (12 * n));
  if (interval === "week") return Math.round((unit * 52) / (12 * n));
  if (interval === "day") return Math.round((unit * 365) / (12 * n));
  // month (default)
  return Math.round(unit / n);
}

// Paginate a Stripe list endpoint with a hard page cap (defensive).
async function listAll(resource, params = {}, maxPages = 50) {
  const out = [];
  let startingAfter;
  for (let page = 0; page < maxPages; page++) {
    const res = await resource.list({ limit: 100, ...params, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    out.push(...res.data);
    if (!res.has_more || res.data.length === 0) break;
    startingAfter = res.data[res.data.length - 1].id;
  }
  return out;
}

// Window helpers — "collected" and "fee revenue" are period figures. Default to
// the last 30 days ending now (callers can pass explicit unix seconds).
function defaultWindow() {
  const now = Math.floor(Date.now() / 1000);
  return { gte: now - 30 * 24 * 60 * 60, lte: now };
}

// Compute all verified figures live from Stripe. Throws on any Stripe error so
// the caller can fall back to cache. Returns figures in cents.
async function computeLive(window) {
  const win = window || defaultWindow();

  // 1) Active subscriptions → verified MRR (and ARR = MRR × 12).
  const activeSubs = await listAll(stripe.subscriptions, { status: "active", expand: ["data.items.data.price"] });
  let mrrCents = 0;
  for (const sub of activeSubs) {
    for (const item of sub.items?.data || []) {
      mrrCents += monthlyEquivCents(item.price, item.quantity);
    }
  }

  // 2) Past-due subscriptions (count + their monthly value at risk).
  const pastDueSubs = await listAll(stripe.subscriptions, { status: "past_due", expand: ["data.items.data.price"] });
  let pastDueMrrCents = 0;
  for (const sub of pastDueSubs) {
    for (const item of sub.items?.data || []) pastDueMrrCents += monthlyEquivCents(item.price, item.quantity);
  }

  // 3) Collected — sum amount_paid on paid invoices in the window.
  const paidInvoices = await listAll(stripe.invoices, { status: "paid", created: { gte: win.gte, lte: win.lte } });
  const collectedCents = paidInvoices.reduce((s, inv) => s + Number(inv.amount_paid || 0), 0);

  // 4) Outstanding — open invoices (amount_due not yet paid), all-time open.
  const openInvoices = await listAll(stripe.invoices, { status: "open" });
  let outstandingCents = 0;
  let pastDueInvoiceCents = 0;
  const nowSec = Math.floor(Date.now() / 1000);
  for (const inv of openInvoices) {
    const due = Number(inv.amount_remaining ?? inv.amount_due ?? 0);
    outstandingCents += due;
    if (inv.due_date && inv.due_date < nowSec) pastDueInvoiceCents += due;
  }

  // 5) Platform transaction-fee revenue actually collected in the window.
  let feeRevenueCents = 0;
  let feeRevenueAvailable = true;
  try {
    const fees = await listAll(stripe.applicationFees, { created: { gte: win.gte, lte: win.lte } });
    feeRevenueCents = fees.reduce((s, f) => s + Number(f.amount || 0), 0);
  } catch {
    // Application fees require Connect; if not enabled, mark unavailable rather
    // than report 0 as if measured.
    feeRevenueAvailable = false;
    feeRevenueCents = null;
  }

  return {
    mrrCents,
    arrCents: mrrCents * 12,
    collectedCents,
    outstandingCents,
    pastDueInvoiceCents,
    pastDueMrrCents,
    feeRevenueCents,
    feeRevenueAvailable,
    counts: {
      activeSubscriptions: activeSubs.length,
      pastDueSubscriptions: pastDueSubs.length,
      paidInvoices: paidInvoices.length,
      openInvoices: openInvoices.length,
    },
    window: win,
  };
}

async function readCache() {
  try {
    const snap = await adminDb.collection(CACHE_COLLECTION).doc(CACHE_DOC).get();
    if (!snap.exists) return null;
    return snap.data();
  } catch {
    return null;
  }
}

async function writeCache(payload) {
  try {
    await adminDb.collection(CACHE_COLLECTION).doc(CACHE_DOC).set(payload, { merge: true });
  } catch {
    /* cache write is best-effort — never block a verified read on it */
  }
}

// Public entry point. Returns:
//   { status, verifiedAt, figures, stale, note? }
// figures is always present (nulls where a specific actual is unavailable).
export async function getVerifiedBilling({ window = null, forceRefresh = false } = {}) {
  const cache = await readCache();

  if (!stripeKeyPresent()) {
    if (cache?.figures) {
      return { status: BILLING_STATUS.STALE, verifiedAt: cache.verifiedAt || null, figures: cache.figures, stale: true, note: "Stripe key not present in this environment; showing last verified figures." };
    }
    return { status: BILLING_STATUS.UNAVAILABLE, verifiedAt: null, figures: null, stale: true, note: "No Stripe key and no prior verified figures. Run on an environment with the live key." };
  }

  // Key present: try live. If a very recent cache exists and no refresh forced,
  // we still recompute here (billing is low-volume and must be trustworthy).
  try {
    const figures = await computeLive(window);
    const verifiedAt = new Date().toISOString();
    await writeCache({ verifiedAt, figures });
    return { status: BILLING_STATUS.VERIFIED, verifiedAt, figures, stale: false };
  } catch (e) {
    if (cache?.figures) {
      return { status: BILLING_STATUS.STALE, verifiedAt: cache.verifiedAt || null, figures: cache.figures, stale: true, note: `Stripe unreachable (${e?.message || "error"}); showing last verified figures.` };
    }
    return { status: BILLING_STATUS.UNAVAILABLE, verifiedAt: null, figures: null, stale: true, note: `Stripe unreachable and no prior verified figures (${e?.message || "error"}).` };
  }
}

// Internals exposed for unit testing the degradation/normalization logic.
export const __testing = { monthlyEquivCents, stripeKeyPresent, BILLING_STATUS };
