// Pure pricing calculations — safe to import in both client and server components.
// No firebase-admin dependency.

// ─── Default tiers (used when tenant has no custom pricingConfig) ─────────────
export const SQFT_TIERS = [
  { name: "Tiny",   label: "Studio / Under 800 sqft",  max: 800 },
  { name: "Small",  label: "801 – 2,500 sqft",         max: 2500 },
  { name: "Medium", label: "2,501 – 4,000 sqft",       max: 4000 },
  { name: "Large",  label: "4,001 – 6,000 sqft",       max: 6000 },
  { name: "XL",     label: "6,001 – 8,500 sqft",       max: 8500 },
  { name: "XXL",    label: "8,500+ sqft",               max: Infinity },
];

// ─── Resolve active tiers from optional tenant pricingConfig ─────────────────
// pricingConfig: { mode: "sqft"|"photos"|"flat", tiers: [{ name, label, max }] }
export function getActiveTiers(pricingConfig) {
  if (pricingConfig?.tiers && pricingConfig.tiers.length > 0) {
    return pricingConfig.tiers;
  }
  return SQFT_TIERS;
}

export function getPricingMode(pricingConfig) {
  return pricingConfig?.mode || "sqft";
}

// Get the gate label: "Square Footage", "Number of Photos", or custom admin-configured name
export function getPricingLabel(pricingConfig) {
  const mode = getPricingMode(pricingConfig);
  if (mode === "photos") return "Number of Photos";
  if (mode === "flat")   return null; // no gate needed
  if (mode === "custom") return pricingConfig?.customGateLabel || "Value";
  return pricingConfig?.unit === "sqm" ? "Square Meters" : "Square Footage"; // default sqft
}

// Short unit suffix for the size gate ("sq ft" / "m²").
export function getMeasurementUnitLabel(pricingConfig) {
  return pricingConfig?.unit === "sqm" ? "m²" : "sq ft";
}

// ─── Tier resolution ──────────────────────────────────────────────────────────
export function getSqftTier(sqft, pricingConfig) {
  const tiers = getActiveTiers(pricingConfig);
  const val   = parseInt(sqft, 10);
  if (!val || val <= 0) return null;
  for (const tier of tiers) {
    if (val <= tier.max) return tier.name;
  }
  return tiers[tiers.length - 1]?.name || null;
}

// Clamp a client-supplied money value: negative, NaN, or non-numeric input
// becomes 0 so it can never reduce a server-computed price.
export function clampMoney(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Round a money amount to whole cents (never whole dollars). Use this for every
// deposit / balance / discount computation so a 50% deposit on $265 is $132.50,
// not $133. Stripe is charged Math.round(amount * 100) cents downstream.
export function roundMoney(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

// ─── Quantity fixed-price options ─────────────────────────────────────────────
// A product can offer discrete "buy N for $X" choices (e.g. "1 Photo — $40",
// "3 Photos — $100"). When quantityOptions exist they are the ONLY pricing source
// for that item — sqft tiers are ignored. The customer picks one option; each
// option is a fixed TOTAL price. optionIndex selects which one (default 0).
export function hasQuantityOptions(item) {
  return Array.isArray(item?.quantityOptions) && item.quantityOptions.length > 0;
}

export function getQuantityOption(item, optionIndex) {
  if (!hasQuantityOptions(item)) return null;
  const opts = item.quantityOptions;
  const i = Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < opts.length ? optionIndex : 0;
  return { ...opts[i], index: i };
}

// ─── Item price helpers ───────────────────────────────────────────────────────
export function getItemPrice(item, tier, optionIndex) {
  // Quantity options take precedence over sqft tiers / flat price.
  if (hasQuantityOptions(item)) {
    const opt = getQuantityOption(item, optionIndex);
    return Number(opt?.price) || 0;
  }
  if (item.priceTiers && tier && item.priceTiers[tier] !== undefined) {
    return item.priceTiers[tier];
  }
  return item.price ?? 0;
}

export function getFromPrice(item, pricingConfig) {
  if (hasQuantityOptions(item)) {
    const vals = item.quantityOptions
      .map((o) => Number(o?.price))
      .filter((v) => Number.isFinite(v) && v > 0);
    if (vals.length) return Math.min(...vals);
    return item.price ?? 0;
  }
  if (item.priceTiers && typeof item.priceTiers === "object") {
    const tiers     = getActiveTiers(pricingConfig);
    const namedVals = tiers
      .map((t) => item.priceTiers[t.name])
      .filter((v) => typeof v === "number" && v > 0);
    if (namedVals.length) return Math.min(...namedVals);
    // tier name mismatch (stored keys differ from current config) — scan all values
    const allVals = Object.values(item.priceTiers).filter((v) => typeof v === "number" && v > 0);
    if (allVals.length) return Math.min(...allVals);
  }
  return item.price ?? 0;
}

// ─── Deposit calculation ──────────────────────────────────────────────────────
// depositConfig: { type: "percent" | "fixed" | "none", value: number }
export function calculateDeposit(subtotal, depositConfig) {
  if (!depositConfig || depositConfig.type === "percent") {
    const pct = depositConfig?.value ?? 50;
    return Math.round(subtotal * (pct / 100) * 100) / 100;
  }
  if (depositConfig.type === "fixed") {
    return Math.min(Number(depositConfig.value) || 0, subtotal);
  }
  if (depositConfig.type === "none") {
    return 0; // pay in full only, no deposit
  }
  return Math.round(subtotal * 0.5 * 100) / 100;
}

export function depositLabel(depositConfig) {
  if (!depositConfig || depositConfig.type === "percent") {
    return `${depositConfig?.value ?? 50}% deposit`;
  }
  if (depositConfig.type === "fixed") return `$${depositConfig.value} deposit`;
  if (depositConfig.type === "none") return "Pay in full";
  return "50% deposit";
}

// ─── Full price calculation ───────────────────────────────────────────────────
// packageIdOrIds: string | string[] — supports both single and multi-select
// itemOptions: { [itemId]: optionIndex } — selected quantity option per item.
export function calculateTenantPrice(packageIdOrIds, serviceIds, addonIds, travelFee = 0, catalog, squareFootage = 0, itemOptions = {}) {
  const { packages = [], services = [], addons = [], pricingConfig, bookingConfig } = catalog;
  const tier = getSqftTier(squareFootage, pricingConfig);
  const opt  = (id) => (itemOptions && itemOptions[id] != null ? itemOptions[id] : undefined);

  // Normalise to array (backward-compatible with single string)
  const pkgIds = Array.isArray(packageIdOrIds)
    ? packageIdOrIds
    : (packageIdOrIds ? [packageIdOrIds] : []);

  let base = 0;
  // Sum all selected packages
  base += pkgIds.reduce((sum, pid) => {
    const pkg = packages.find((p) => p.id === pid);
    return sum + (pkg ? getItemPrice(pkg, tier, opt(pid)) : 0);
  }, 0);
  // Always add a la carte services on top (even when packages are selected)
  base += (serviceIds || []).reduce((sum, id) => {
    const svc = services.find((s) => s.id === id);
    return sum + (svc ? getItemPrice(svc, tier, opt(id)) : 0);
  }, 0);

  const addonTotal = (addonIds || []).reduce((sum, id) => {
    const addon = addons.find((a) => a.id === id);
    return sum + (addon ? getItemPrice(addon, tier, opt(id)) : 0);
  }, 0);

  const subtotal = base + addonTotal + travelFee;
  const deposit  = calculateDeposit(subtotal, bookingConfig?.deposit);
  const balance  = subtotal - deposit;

  return { base, addonTotal, travelFee, subtotal, deposit, balance, tier };
}

export function formatPrice(dollars, { currency = "USD", locale = "en-US" } = {}) {
  const hasCents = Math.round((dollars % 1) * 100) !== 0;
  return new Intl.NumberFormat(locale, {
    style: "currency", currency,
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(dollars);
}
