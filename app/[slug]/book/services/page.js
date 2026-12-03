import TenantBookStep1Client from "../Step1Client";

// Stage 2 route — Services. Reached after the Property stage. No form slug in the
// URL, so the client reads the active form from the booking store and fetches the
// matching (category-filtered) catalog itself. Passing only `slug` (no catalog)
// puts the client in its client-fetch mode.
export default function TenantBookServices({ params }) {
  return <TenantBookStep1Client slug={params.slug} />;
}
