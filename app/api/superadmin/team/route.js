import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import { normalizeEmail } from "@/lib/agentIdentity";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/superadmin/team
// Cross-tenant team-member directory. READ-ONLY. Lists every photographer's team
// members across all tenants, deduped by normalized email (one person who works
// for two studios is one row with two tenant associations), Auth-enriched with
// verified / last-login / disabled. No tokens or secrets.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const q        = (url.searchParams.get("q") || "").trim().toLowerCase();
  const fTenant  = url.searchParams.get("tenant") || "";
  const sort     = url.searchParams.get("sort") || "name"; // name|email|lastLogin
  const dir      = url.searchParams.get("dir") === "asc" ? 1 : -1;

  const tenantsSnap = await adminDb.collection("tenants").limit(1000).get();
  const tenantName = {};
  tenantsSnap.docs.forEach((d) => { tenantName[d.id] = d.data()?.businessName || d.data()?.name || null; });

  const teamSnap = await adminDb.collectionGroup("team").limit(5000).get();

  // Dedupe by normalized email.
  const byEmail = new Map();
  for (const d of teamSnap.docs) {
    const tenantId = d.ref.parent.parent?.id || null;
    if (!tenantId) continue;
    const data = d.data() || {};
    const email = normalizeEmail(data.email);
    if (!email) continue;
    let row = byEmail.get(email);
    if (!row) {
      row = { email, name: "", roles: new Set(), tenantAssociations: [] };
      byEmail.set(email, row);
    }
    if (!row.name && data.name) row.name = data.name;
    if (data.role) row.roles.add(data.role);
    row.tenantAssociations.push({
      tenantId, businessName: tenantName[tenantId] || null,
      role: data.role || null,
      active: data.active !== false,
      isQc: !!data.isQc,
      showInScheduling: data.showInScheduling !== false,
    });
  }

  const identities = [...byEmail.values()];
  const authByEmail = await enrichAuthByEmail(identities.map((r) => r.email));

  let rows = identities.map((r) => {
    const auth = authByEmail[r.email] || null;
    return {
      email: r.email,
      name: r.name || null,
      roles: [...r.roles],
      businesses: r.tenantAssociations,
      businessCount: r.tenantAssociations.length,
      active: r.tenantAssociations.some((a) => a.active),
      emailVerified: auth ? auth.emailVerified : null,
      lastLoginAtMs: auth ? auth.lastLoginAtMs : null,
      lastLoginAt: auth && auth.lastLoginAtMs ? new Date(auth.lastLoginAtMs).toISOString() : null,
      accountStatus: auth ? (auth.disabled ? "suspended" : "active") : null,
      _tenantIds: r.tenantAssociations.map((a) => a.tenantId),
    };
  });

  if (q) rows = rows.filter((r) => `${r.name || ""} ${r.email}`.toLowerCase().includes(q));
  if (fTenant) rows = rows.filter((r) => r._tenantIds.includes(fTenant));

  const cmp = {
    name:      (a, b) => String(a.name || "").localeCompare(String(b.name || "")),
    email:     (a, b) => a.email.localeCompare(b.email),
    lastLogin: (a, b) => (a.lastLoginAtMs || 0) - (b.lastLoginAtMs || 0),
  }[sort] || null;
  if (cmp) rows = rows.slice().sort((a, b) => cmp(a, b) * dir);

  const summary = {
    total: identities.length,
    registered: rows.filter((r) => r.accountStatus != null).length,
    suspended: rows.filter((r) => r.accountStatus === "suspended").length,
  };

  return Response.json({ rows: rows.map(({ _tenantIds, ...r }) => r), total: rows.length, summary });
}
