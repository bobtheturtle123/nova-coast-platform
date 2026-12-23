// lib/legal/controls.js
// ─────────────────────────────────────────────────────────────────────────────
// Pure policy predicates ported verbatim (semantics-preserving) from the V2
// legal package reference (controls.mjs). These are PURE FUNCTIONS over
// server-verified facts: no I/O, no deletion, no charge, no Firestore. They
// encode the package's non-negotiable rules so the enforcement layers (media
// lifecycle, seller-payment eligibility, billing notices, spend caps) all share
// one audited definition instead of re-deriving the math per call site.
//
// Inputs are server-verified facts. Never trust client-supplied costs or dates.
// Any enforcement that consumes a counter must do so inside a single server
// transaction (see fits()).
// ─────────────────────────────────────────────────────────────────────────────

const DAY = 86400000;

/**
 * Media retention lifecycle.
 *   - original files: available 90 days from start
 *   - renditions:     available 365 days from start (or an explicit extension)
 *   - export window:  +30 days after the public end (or after the 90/365 windows)
 * The earlier of (anniversary window, export end) always wins. Bad/partial input
 * returns { review: true } so the caller routes to human review rather than
 * guessing a deletion or exposure decision.
 *
 * @param {{start:number, now:number, end?:number, extension?:number}} p epoch ms
 */
export function media({ start, now, end, extension } = {}) {
  if (
    ![start, now, end, extension].filter((v) => v !== undefined).every(
      (v) => Number.isSafeInteger(v) && v >= 0
    ) ||
    start === undefined ||
    now === undefined ||
    now < start ||
    end < start
  ) {
    return { review: true };
  }
  const publicEnd = end ?? Infinity;
  const exportEnd = publicEnd + 30 * DAY;
  const originalEnd = Math.min(start + 90 * DAY, exportEnd);
  const renditionEnd = Math.min(Math.max(start + 365 * DAY, extension ?? 0), exportEnd);
  return {
    originalEnd,
    renditionEnd,
    original: now < originalEnd,
    rendition: now < renditionEnd,
    publicEligible: now < Math.min(publicEnd, renditionEnd),
    exportWindow: now >= publicEnd && now < exportEnd,
  };
}

/**
 * Seller-payment eligibility for DIRECT charges. A connected account may take
 * new direct charges only when Stripe (not the platform) bears payment losses
 * AND every verification flag is independently true. Supports both the v1
 * (controller.losses.payments) and v2 (defaults.responsibilities.losses_collector)
 * account shapes. Any missing/false flag → not eligible (fail closed).
 *
 * @param {object} a            connected-account object (server-fetched)
 * @param {1|2} version         account-shape version
 * @param {string} tenantAccount the tenant's expected connected-account id
 * @param {object} verified     { sameMode, sellerPaysFees, activeCapabilities,
 *                                chargesEnabled, direct, approvedOrder }
 */
export function eligible(a, version, tenantAccount, verified) {
  const losses =
    version === 1
      ? a?.controller?.losses?.payments
      : version === 2
      ? a?.defaults?.responsibilities?.losses_collector
      : null;
  return (
    !!tenantAccount &&
    a?.id === tenantAccount &&
    losses === "stripe" &&
    ["sameMode", "sellerPaysFees", "activeCapabilities", "chargesEnabled", "direct", "approvedOrder"].every(
      (k) => verified?.[k] === true
    )
  );
}

/**
 * Which advance notices are due today, given days remaining. Encodes the
 * package's notice windows (long promo, annual renewal, fee change) so billing
 * never surprises a customer. Returns the notice codes to send now.
 *
 * @param {number} daysLeft
 * @param {{longPromo?:boolean, annual?:boolean, feeChange?:boolean}} kinds
 */
export function notices(daysLeft, { longPromo = false, annual = false, feeChange = false } = {}) {
  return [
    longPromo && daysLeft === 10 && "promo",
    annual && daysLeft === 30 && "renewal",
    feeChange && daysLeft === 30 && "advance",
    feeChange && daysLeft === 14 && "fee",
  ].filter(Boolean);
}

/**
 * Spend/usage cap check. Every applicable counter must satisfy
 * used + reserved + cost <= limit. Call inside a single server transaction that
 * reserves atomically; never trust client-supplied costs. Empty list or a
 * malformed counter → false (fail closed).
 *
 * @param {Array<{used:number, reserved:number, cost:number, limit:number}>} counters
 */
export function fits(counters) {
  return (
    Array.isArray(counters) &&
    counters.length > 0 &&
    counters.every(
      ({ used, reserved, cost, limit }) =>
        [used, reserved, cost, limit].every((v) => Number.isSafeInteger(v) && v >= 0) &&
        used + reserved + cost <= limit
    )
  );
}
