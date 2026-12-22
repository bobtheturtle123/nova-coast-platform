// Storage add-on configuration — DEFINITIONS ONLY, not enforced limits.
//
// Today every plan shares the flat 10 TB cap (see STORAGE_LIMIT_BYTES in
// lib/storage.js) and nothing here changes that. This module is a planning
// surface: it describes *proposed* per-plan baseline allowances and optional
// paid add-on tiers so the Super Admin storage/economics views can model
// revenue and margin against the upcoming R2 rate. No public terms change, no
// upload is blocked by anything in this file, and no limit is wired to
// enforcement. Flip to enforced limits only behind an explicit product
// decision — this file is intentionally inert config.

import { GB, TB, R2_STORAGE_USD_PER_GB_MONTH, R2_UPCOMING_USD_PER_GB_MONTH } from "@/lib/storage";

// Proposed baseline storage included with each subscription tier. These are
// modeling assumptions for the planner, NOT the live 10 TB cap.
export const PROPOSED_PLAN_ALLOWANCE_BYTES = {
  solo:   0.5 * TB,
  studio: 1.5 * TB,
  pro:    3 * TB,
  scale:  6 * TB,
};

// Optional paid add-on tiers (proposed). `priceUsd` is the proposed monthly
// price for the extra `bytes` of allowance; everything here is a definition the
// UI can render and cost out, not an enforced entitlement.
// NOTE: 1 TB of R2 costs ≈ $15.36/mo at the current rate and ≈ $18.94/mo at the
// upcoming rate (binary TB × per-GB rate). Prices are set to cover cost with a
// healthy margin at BOTH rates — the storageAddons tests enforce coversCost.
export const STORAGE_ADDON_TIERS = [
  { id: "addon_500gb", label: "+500 GB", bytes: 0.5 * TB, priceUsd: 19 },
  { id: "addon_1tb",   label: "+1 TB",   bytes: 1 * TB,   priceUsd: 39 },
  { id: "addon_3tb",   label: "+3 TB",   bytes: 3 * TB,   priceUsd: 99 },
  { id: "addon_5tb",   label: "+5 TB",   bytes: 5 * TB,   priceUsd: 149 },
];

// Raw monthly cost (USD) to serve `bytes` of storage at a given per-GB rate.
// Defaults to the ACTUAL rate; pass `upcoming: true` for scenario modeling.
export function addonStorageCostUsd(bytes = 0, { upcoming = false } = {}) {
  const rate = upcoming ? R2_UPCOMING_USD_PER_GB_MONTH : R2_STORAGE_USD_PER_GB_MONTH;
  return (Math.max(0, bytes) / GB) * rate;
}

// Margin analysis for one add-on tier at a given rate: cost basis, gross
// margin, and whether the proposed price covers cost at the upcoming rate.
export function addonMargin(tier, { upcoming = false } = {}) {
  if (!tier) return null;
  const cost = addonStorageCostUsd(tier.bytes, { upcoming });
  const marginUsd = tier.priceUsd - cost;
  const marginPct = tier.priceUsd > 0 ? (marginUsd / tier.priceUsd) * 100 : 0;
  return {
    id: tier.id,
    label: tier.label,
    bytes: tier.bytes,
    priceUsd: tier.priceUsd,
    costUsd: +cost.toFixed(2),
    marginUsd: +marginUsd.toFixed(2),
    marginPct: +marginPct.toFixed(1),
    coversCost: marginUsd >= 0,
    rateBasis: upcoming ? "upcoming" : "actual",
  };
}

// Convenience: margin for every tier at both the actual and upcoming rates.
export function allAddonMargins() {
  return STORAGE_ADDON_TIERS.map((t) => ({
    ...t,
    actual: addonMargin(t, { upcoming: false }),
    upcoming: addonMargin(t, { upcoming: true }),
  }));
}
