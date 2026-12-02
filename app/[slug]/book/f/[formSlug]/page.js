import { getTenantBySlug, getTenantForm, getTenantCatalog } from "@/lib/tenants";
import { notFound } from "next/navigation";
import TenantBookStep1Client from "../../Step1Client";

// Per-form booking entry: /[slug]/book/f/[formSlug]
// Resolves the tenant's named booking form, filters the catalog to the form's
// assigned categories, and renders the standard Step-1 wizard with the form
// config threaded through. Steps 2–6 reuse the existing screens and read the
// active form from the booking store.
export default async function TenantBookFormStep1({ params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) notFound();

  const form = await getTenantForm(tenant.id, params.formSlug);
  if (!form) notFound();

  const catalog = await getTenantCatalog(tenant.id, form);

  return (
    <TenantBookStep1Client
      slug={params.slug}
      tenantId={tenant.id}
      tenantName={tenant.businessName}
      catalog={catalog}
      form={catalog.form}
    />
  );
}
