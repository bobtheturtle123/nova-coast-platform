import { getTenantBySlug, getTenantCatalog, listTenantForms } from "@/lib/tenants";
import { notFound } from "next/navigation";
import PropertyClient from "./PropertyClient";
import TenantBookStep1Client from "./Step1Client";

// Resolve which booking form governs the default /[slug]/book flow. The tenant
// designates this on the dashboard Forms page (portalBookingFormSlug) so the
// default booking experience uses THEIR form's settings — category filtering,
// field config, and per-form toggles like showRetainers — instead of the raw
// whole-catalog tenant defaults. Resolution order mirrors the agent portal's
// "Book New Shoot" button (app/[slug]/agent/layout.js):
//   1. The tenant's chosen form, if it exists and is active.
//   2. If exactly one active form exists, use it.
//   3. Otherwise null → the raw whole-catalog tenant flow.
async function resolveDefaultForm(tenant) {
  if (!tenant?.id) return null;
  let forms = [];
  try { forms = await listTenantForms(tenant.id); } catch { return null; }
  const active = forms.filter((f) => f.active);
  if (!active.length) return null;
  const chosen = tenant.portalBookingFormSlug
    ? active.find((f) => f.slug === tenant.portalBookingFormSlug)
    : null;
  return chosen || (active.length === 1 ? active[0] : null);
}

// Booking entry (default flow). Stage 1 is Property; renders the Property stage
// first — unless the resolved default form disabled Property (steps.property ===
// false), in which case Services leads. When a portal/default form resolves, the
// catalog is form-filtered and both clients seed the booking store with the form
// config, so the whole default flow honors that form's settings.
export default async function TenantBookEntry({ params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) notFound();

  const form = await resolveDefaultForm(tenant);
  const catalog = await getTenantCatalog(tenant.id, form || undefined);

  const common = {
    slug: params.slug,
    tenantId: tenant.id,
    tenantName: tenant.businessName,
    catalog,
    form: catalog.form || null,
  };

  // With a resolved form, honor its leading stage; without one, always Property.
  const propertyEnabled = catalog.form ? catalog.form?.steps?.property !== false : true;

  return propertyEnabled
    ? <PropertyClient {...common} />
    : <TenantBookStep1Client {...common} />;
}
