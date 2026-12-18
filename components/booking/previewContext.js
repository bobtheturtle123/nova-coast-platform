"use client";

import { createContext, useContext } from "react";
import { useRouter } from "next/navigation";

// ─── Booking preview plumbing ────────────────────────────────────────────────
// The Form Builder renders the REAL customer-facing booking components inside an
// iframe preview harness. To avoid building a separate imitation that can drift,
// the exact same components run — but in a guarded "preview mode" where:
//   • step navigation becomes internal step-switching (no route change), and
//   • every write (bookings/create, Stripe intents, verify-payment, etc.) is a
//     no-op, so a preview can never create a real transaction or record.
//
// When `enabled` is false (the normal customer flow) every helper below falls
// straight through to the real router / real behavior — production is unchanged.
export const BookingPreviewContext = createContext(null);

export function useBookingPreview() {
  return useContext(BookingPreviewContext);
}

// Map a booking-flow href to a logical step name so preview navigation can switch
// the harness step instead of pushing a route.
function hrefToStep(href, firstStep) {
  const h = String(href || "");
  if (/\/confirmation(\b|\/|\?|$)/.test(h)) return "confirmation";
  if (/\/checkout(\b|\/|\?|$)/.test(h))     return "checkout";
  if (/\/schedule(\b|\/|\?|$)/.test(h))     return "schedule";
  if (/\/property(\b|\/|\?|$)/.test(h))     return "property";
  if (/\/services(\b|\/|\?|$)/.test(h))     return "services";
  // Entry URL (/book or /book/f/<slug>) — the first enabled step lives here.
  return firstStep || "services";
}

// Drop-in replacement for useRouter() inside booking components. In preview it
// returns a router-shaped object whose push/replace switch the harness step;
// otherwise it returns the real Next.js router untouched.
export function useBookingNav() {
  const router = useRouter();
  const preview = useContext(BookingPreviewContext);
  if (!preview?.enabled) return router;
  const nav = (href) => preview.goStep(hrefToStep(href, preview.firstStep));
  return {
    push: nav,
    replace: nav,
    prefetch: () => {},
    back: () => {},
    forward: () => {},
    refresh: () => {},
  };
}
