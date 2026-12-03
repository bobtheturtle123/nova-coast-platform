import CheckoutClient from "../CheckoutClient";

// Stage 4 route — Checkout. Merges the former Review + Payment steps into one
// screen (editable summary, contact info, promo, agreements, deposit/payment).
// All booking context is read from the store, so this is a thin client wrapper.
export default function TenantBookCheckout() {
  return <CheckoutClient />;
}
