import { getTenantBySlug } from "@/lib/tenants";
import AgentPortalShell from "@/components/agent/AgentPortalShell";
import "./portal.css";

export default async function AgentPortalLayout({ children, params }) {
  const tenant  = await getTenantBySlug(params.slug);
  const primary = tenant?.branding?.primaryColor || "#337dd0";
  const name    = tenant?.branding?.businessName || tenant?.businessName || "Client Portal";
  const logoUrl = tenant?.branding?.logoUrl || null;

  return (
    <AgentPortalShell slug={params.slug} brand={{ name, logoUrl, primary }}>
      {children}
    </AgentPortalShell>
  );
}
