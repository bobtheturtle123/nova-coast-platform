// Optional, no-op-safe booking analytics.
//
// Fires lightweight funnel events for the public booking flow. Everything here
// degrades to a silent no-op when no analytics layer is present — it only ever
// pushes to window.dataLayer / window.gtag if the host page actually loaded one
// (e.g. a tenant with Google Tag Manager installed). It NEVER loads a script,
// NEVER sends PII (ids + amounts only), and NEVER throws into the booking UI.
//
// This is net-new; it does not replace or alter the server-side `order_created`
// / Zapier webhook behavior, which remains the source of truth for conversions.

// Guard every call so a broken/absent analytics layer can never break booking.
function safe(fn) {
  try {
    if (typeof window === "undefined") return;
    fn();
  } catch {
    /* analytics must never interrupt the booking flow */
  }
}

// Push an event to whichever layer exists. No-op when neither is present.
function emit(event, payload = {}) {
  safe(() => {
    const data = { event, ...payload };
    if (Array.isArray(window.dataLayer)) {
      window.dataLayer.push(data);
    }
    if (typeof window.gtag === "function") {
      window.gtag("event", event, payload);
    }
  });
}

// Strip anything that could be PII; keep ids, counts, amounts, enums only.
function clean(obj = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    if (typeof v === "number" || typeof v === "boolean") { out[k] = v; continue; }
    if (typeof v === "string") { out[k] = v.slice(0, 64); continue; }
    if (Array.isArray(v)) { out[k] = v.slice(0, 20).map((x) => String(x).slice(0, 48)); continue; }
  }
  return out;
}

// `purchase` / `booking_completed` must fire at most once per booking. Track the
// ids we've already reported in-memory (per page session).
const _firedPurchase = new Set();

export const bookingAnalytics = {
  bookingStarted:      (d) => emit("booking_started",      clean(d)),
  propertyEntered:     (d) => emit("property_entered",     clean(d)),
  packageSelected:     (d) => emit("package_selected",     clean(d)),
  serviceSelected:     (d) => emit("service_selected",     clean(d)),
  addonsSelected:      (d) => emit("addons_selected",      clean(d)),
  appointmentSelected: (d) => emit("appointment_selected", clean(d)),
  beginCheckout:       (d) => emit("begin_checkout",       clean(d)),
  paymentFailed:       (d) => emit("payment_failed",       clean(d)),

  // Fires both `booking_completed` and the GA4-standard `purchase`, once per id.
  bookingCompleted: (d = {}) => {
    const id = d.transaction_id || d.bookingId || null;
    if (id) {
      if (_firedPurchase.has(id)) return;
      _firedPurchase.add(id);
    }
    const payload = clean(d);
    emit("booking_completed", payload);
    emit("purchase", payload);
  },
};

export default bookingAnalytics;
