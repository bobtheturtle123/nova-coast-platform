import { getTenantBySlug, getTenantForm, getTenantCatalog } from "@/lib/tenants";
import { notFound } from "next/navigation";
import PropertyClient from "../../PropertyClient";
import TenantBookStep1Client from "../../Step1Client";

// Per-form booking entry: /[slug]/book/f/[formSlug]
// Resolves the tenant's named booking form, filters the catalog to the form's
// assigned categories, and renders the FIRST enabled stage. Property leads
// unless the form disabled it (steps.property === false) — then Services leads.
// Both clients initialize the booking store with the form config.
export default async function TenantBookFormEntry({ params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) notFound();

  const form = await getTenantForm(tenant.id, params.formSlug);
  if (!form) notFound();

  const catalog = await getTenantCatalog(tenant.id, form);
  const propertyEnabled = catalog.form?.steps?.property !== false;

  const common = {
    slug: params.slug,
    tenantId: tenant.id,
    tenantName: tenant.businessName,
    catalog,
    form: catalog.form,
  };

  return propertyEnabled
    ? <PropertyClient {...common} />
    : <TenantBookStep1Client {...common} />;
}
