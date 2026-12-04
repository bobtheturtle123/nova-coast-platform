import { getTenantBySlug, listTenantForms } from "@/lib/tenants";
import AgentPortalShell from "@/components/agent/AgentPortalShell";
import "./portal.css";

// Resolve where the portal's "Book New Shoot" button sends the agent. The tenant
// chooses this on the dashboard Forms page (portalBookingFormSlug) so the portal
// uses THEIR niche's form (e.g. a size-priced real-estate form that collects
// square footage) instead of the generic whole-catalog flow. Resolution order:
//   1. The tenant's chosen form, if it exists and is active.
//   2. If exactly one active form exists, use it.
//   3. Otherwise the default catalog flow at /{slug}/book.
async function resolveBookHref(tenant, slug) {
  const fallback = `/${slug}/book`;
  if (!tenant?.id) return fallback;
  let forms = [];
  try { forms = await listTenantForms(tenant.id); } catch { return fallback; }
  const active = forms.filter((f) => f.active);
  if (!active.length) return fallback;

  const chosen = tenant.portalBookingFormSlug
    ? active.find((f) => f.slug === tenant.portalBookingFormSlug)
    : null;
  const target = chosen || (active.length === 1 ? active[0] : null);
  return target ? `/${slug}/book/f/${target.slug}` : fallback;
}

export default async function AgentPortalLayout({ children, params }) {
  const tenant  = await getTenantBySlug(params.slug);
  const primary = tenant?.branding?.primaryColor || "#337dd0";
  const name    = tenant?.branding?.businessName || tenant?.businessName || "Client Portal";
  const logoUrl = tenant?.branding?.logoUrl || null;
  const bookHref = await resolveBookHref(tenant, params.slug);

  return (
    <AgentPortalShell slug={params.slug} brand={{ name, logoUrl, primary }} bookHref={bookHref}>
      {children}
    </AgentPortalShell>
  );
}
