import { describe, it, expect, vi } from "vitest";

// lib/storage.js imports firebase-admin at module load (for the counter
// helpers), which throws without creds. The add-on math is pure, so stub the
// admin module; nothing in these tests touches Firestore.
vi.mock("@/lib/firebase-admin", () => ({ adminDb: {}, adminAuth: {} }));
vi.mock("firebase-admin/firestore", () => ({ FieldValue: { increment: (n) => n } }));

import {
  PROPOSED_PLAN_ALLOWANCE_BYTES,
  STORAGE_ADDON_TIERS,
  addonStorageCostUsd,
  addonMargin,
  allAddonMargins,
} from "@/lib/storageAddons";
import {
  GB, TB, R2_STORAGE_USD_PER_GB_MONTH, R2_UPCOMING_USD_PER_GB_MONTH,
} from "@/lib/storage";

describe("storageAddons — definitions only, not enforced", () => {
  it("keeps the upcoming rate strictly above the actual rate", () => {
    expect(R2_STORAGE_USD_PER_GB_MONTH).toBe(0.015);
    expect(R2_UPCOMING_USD_PER_GB_MONTH).toBe(0.0185);
    expect(R2_UPCOMING_USD_PER_GB_MONTH).toBeGreaterThan(R2_STORAGE_USD_PER_GB_MONTH);
  });

  it("proposes a per-plan allowance for every modeled plan", () => {
    for (const plan of ["solo", "studio", "pro", "scale"]) {
      expect(PROPOSED_PLAN_ALLOWANCE_BYTES[plan]).toBeGreaterThan(0);
    }
  });

  it("costs storage at the ACTUAL rate by default", () => {
    const bytes = 1 * TB;
    const gb = bytes / GB;
    expect(addonStorageCostUsd(bytes)).toBeCloseTo(gb * 0.015, 6);
  });

  it("costs storage at the UPCOMING rate only when asked", () => {
    const bytes = 1 * TB;
    const gb = bytes / GB;
    expect(addonStorageCostUsd(bytes, { upcoming: true })).toBeCloseTo(gb * 0.0185, 6);
    // and the upcoming cost is higher
    expect(addonStorageCostUsd(bytes, { upcoming: true })).toBeGreaterThan(addonStorageCostUsd(bytes));
  });

  it("never returns negative cost for garbage input", () => {
    expect(addonStorageCostUsd(-5)).toBe(0);
    expect(addonStorageCostUsd(0)).toBe(0);
  });

  it("every proposed add-on tier price covers cost at BOTH rates", () => {
    for (const tier of STORAGE_ADDON_TIERS) {
      const actual = addonMargin(tier, { upcoming: false });
      const upcoming = addonMargin(tier, { upcoming: true });
      expect(actual.coversCost).toBe(true);
      expect(upcoming.coversCost).toBe(true);
      // actual margin is always healthier than upcoming
      expect(actual.marginUsd).toBeGreaterThanOrEqual(upcoming.marginUsd);
    }
  });

  it("computes margin fields correctly for a known tier", () => {
    const tier = { id: "t", label: "+1 TB", bytes: 1 * TB, priceUsd: 15 };
    const m = addonMargin(tier, { upcoming: false });
    const cost = (1 * TB / GB) * 0.015;
    expect(m.costUsd).toBeCloseTo(+cost.toFixed(2), 2);
    expect(m.marginUsd).toBeCloseTo(+(15 - cost).toFixed(2), 2);
    expect(m.rateBasis).toBe("actual");
  });

  it("allAddonMargins returns both rate variants per tier", () => {
    const all = allAddonMargins();
    expect(all).toHaveLength(STORAGE_ADDON_TIERS.length);
    for (const row of all) {
      expect(row.actual.rateBasis).toBe("actual");
      expect(row.upcoming.rateBasis).toBe("upcoming");
    }
  });

  it("returns null margin for a missing tier", () => {
    expect(addonMargin(null)).toBe(null);
  });
});
