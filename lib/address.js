// Shared address formatting (Issue #6).
//
// A booking stores a street `address` plus separate `city`, `state`, `zip`, and
// an optional `unit`. Historically fullAddress was built by blind concatenation
// (`${address}, ${city}, ${state} ${zip}`), which produced duplicated segments
// like "123 Main St, San Diego, San Diego, California 92101" whenever the typed
// street line already contained the city. This helper joins the parts into one
// canonical, de-duplicated string used across the booking page, dashboard,
// emails, Google Calendar and ICS so every surface shows the same address.

function norm(s) {
  return String(s == null ? "" : s).trim().replace(/\s+/g, " ").replace(/,+$/, "").trim();
}

// Does `street` already end with this city (optionally followed by state/zip)?
function streetContainsCity(street, city) {
  if (!street || !city) return false;
  const s = street.toLowerCase();
  const c = city.toLowerCase();
  // Match the city as a trailing, comma- or space-delimited segment.
  return new RegExp(`(^|[,\\s])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([,\\s]|$)`).test(s);
}

/**
 * Build a single canonical address line, skipping empty parts and avoiding a
 * duplicated city when the street line already includes it.
 * @param {{address?:string, unit?:string, city?:string, state?:string, zip?:string}} p
 */
export function formatFullAddress(p = {}) {
  const street = norm(p.address);
  const unit = norm(p.unit);
  const city = norm(p.city);
  const state = norm(p.state);
  const zip = norm(p.zip);

  const streetWithUnit = street && unit
    ? (new RegExp(`(^|[,\\s])(#|unit|apt|suite|ste)\\s*${unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(street)
        ? street                           // unit already in the street line
        : `${street}, #${unit}`)
    : street;

  const parts = [];
  if (streetWithUnit) parts.push(streetWithUnit);
  // Only add the city when the street line doesn't already carry it.
  if (city && !streetContainsCity(street, city)) parts.push(city);

  const stateZip = [state, zip].filter(Boolean).join(" ").trim();
  let out = parts.join(", ");
  if (stateZip) out = out ? `${out}, ${stateZip}` : stateZip;

  // Final safety net: collapse any immediate duplicate comma-segments
  // ("San Diego, San Diego" → "San Diego") that slipped through legacy data.
  const segs = out.split(",").map((x) => x.trim()).filter(Boolean);
  const deduped = segs.filter((seg, i) => i === 0 || seg.toLowerCase() !== segs[i - 1].toLowerCase());
  return deduped.join(", ");
}

/**
 * Normalize an already-stored fullAddress string for display: collapse
 * consecutive duplicate comma-segments. Safe for legacy records that already
 * contain "City, City".
 */
export function dedupeAddress(full) {
  if (!full) return full;
  const segs = String(full).split(",").map((x) => x.trim()).filter(Boolean);
  const deduped = segs.filter((seg, i) => i === 0 || seg.toLowerCase() !== segs[i - 1].toLowerCase());
  return deduped.join(", ");
}
