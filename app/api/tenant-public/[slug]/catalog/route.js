import { getTenantBySlug, getTenantForm, getTenantCatalog } from "@/lib/tenants";

export async function GET(req, { params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) return Response.json({ error: "Not found" }, { status: 404 });

  // Optional ?form=<slug> restricts the catalog to that booking form's
  // categories/product types — so the Services stage of a form flow shows the
  // same filtered catalog the form entry does. No param → full catalog.
  const formSlug = new URL(req.url).searchParams.get("form");
  const form = formSlug ? await getTenantForm(tenant.id, formSlug) : null;

  const catalog = await getTenantCatalog(tenant.id, form);
  return Response.json(catalog);
}
