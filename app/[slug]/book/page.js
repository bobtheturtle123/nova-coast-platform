import { getTenantBySlug, getTenantCatalog } from "@/lib/tenants";
import { notFound } from "next/navigation";
import PropertyClient from "./PropertyClient";

// Booking entry (default flow, whole catalog). Stage 1 is Property; renders the
// Property stage first. (A booking form can disable Property — that lives under
// /book/f/[formSlug] — so the default flow always starts at Property.)
export default async function TenantBookEntry({ params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) notFound();

  const catalog = await getTenantCatalog(tenant.id);

  return (
    <PropertyClient
      slug={params.slug}
      tenantId={tenant.id}
      tenantName={tenant.businessName}
      catalog={catalog}
    />
  );
}
