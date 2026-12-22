// Shared normalized booking for notifications (Issues #3 + #6).
//
// Email/calendar templates read display fields off the booking object
// (`packageName`, `serviceNames`, `addonNames`, `fullAddress`). The stored
// Firestore doc only persists IDs (`packageIds`, `serviceIds`, `addonIds`), so
// passing the raw doc to the renderers yields blank "Services"/"Add-ons" rows
// and a possibly-duplicated address. Every notification path (free-booking
// create, Stripe webhook, verify-payment/verify-session fallbacks, photographer
// assignment/reschedule) should pass the booking THROUGH this helper first so
// recipients see the same complete, accurate details.
//
// Pure + synchronous — pass the tenant catalog in (callers already load it).
// Never fabricates financial data: pricing fields are passed through untouched
// and remain subject to each template's canViewPricing gating.

import { dedupeAddress, formatFullAddress } from "@/lib/address";

export function normalizeBookingForEmail(booking, catalog, formCustomFields = null) {
  if (!booking) return booking;
  const byId = (list, id) => (list || []).find((x) => x && x.id === id);
  const b = { ...booking };

  // Resolve dynamic custom question → answer pairs (every tenant's own
  // questions, never hardcoded) so operational templates can show them. The
  // stored doc keeps answers keyed by field id in `customFields`; the question
  // labels live on the form definition. Only questions that were actually
  // answered are included. Values stay raw here — pricing redaction (for
  // photographers who can't see money) happens at render time.
  const defs = Array.isArray(formCustomFields) ? formCustomFields
    : (Array.isArray(b.customFieldDefs) ? b.customFieldDefs : null);
  if (defs && b.customFields && typeof b.customFields === "object" && !Array.isArray(b.customFields)) {
    const pairs = [];
    for (const f of defs) {
      if (!f || !f.id || !f.label) continue;
      const raw = b.customFields[f.id];
      const val = Array.isArray(raw) ? raw.filter(Boolean).join(", ") : (raw == null ? "" : String(raw));
      if (val.trim()) pairs.push({ label: f.label, value: val.trim(), type: f.type || "text" });
    }
    if (pairs.length) b.customAnswers = pairs;
  }

  if (catalog) {
    const pkgIds = Array.isArray(b.packageIds) && b.packageIds.length
      ? b.packageIds
      : (b.packageId ? [b.packageId] : []);
    if (!b.packageName && pkgIds.length) {
      const names = pkgIds.map((id) => byId(catalog.packages, id)?.name).filter(Boolean);
      if (names.length) b.packageName = names.join(", ");
    }
    if (!(Array.isArray(b.serviceNames) && b.serviceNames.length)) {
      b.serviceNames = (b.serviceIds || []).map((id) => byId(catalog.services, id)?.name).filter(Boolean);
    }
    if (!(Array.isArray(b.addonNames) && b.addonNames.length)) {
      b.addonNames = (b.addonIds || []).map((id) => byId(catalog.addons, id)?.name).filter(Boolean);
    }
  }

  // Canonical, de-duplicated address for every surface.
  if (b.address || b.city || b.fullAddress) {
    b.fullAddress = b.address
      ? formatFullAddress({ address: b.address, unit: b.unit, city: b.city, state: b.state, zip: b.zip })
      : dedupeAddress(b.fullAddress);
  }

  return b;
}
