import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import { normalizeEmail, portalStatusOf, PORTAL_STATUS } from "@/lib/agentIdentity";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/superadmin/users
// Unified identity list = union-by-email of:
//   • tenant owners (tenants.*.email / ownerEmail)
//   • team members (collectionGroup "team")
//   • REGISTERED agents (collectionGroup "agents" with hasAccount === true)
// One row per person, with the ROLE SET they hold (a person can be several), the
// tenants they're associated with, and Auth truth. READ-ONLY; no secrets.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const q      = (url.searchParams.get("q") || "").trim().toLowerCase();
  const fRole  = url.searchParams.get("role") || ""; // owner|team|agent
  const sort   = url.searchParams.get("sort") || "email";
  const dir    = url.searchParams.get("dir") === "asc" ? 1 : -1;

  const tenantsSnap = await adminDb.collection("tenants").limit(1000).get();
  const tenantName = {};
  tenantsSnap.docs.forEach((d) => { tenantName[d.id] = d.data()?.businessName || d.data()?.name || null; });

  const byEmail = new Map();
  const upsert = (email) => {
    const e = normalizeEmail(email);
    if (!e) return null;
    let row = byEmail.get(e);
    if (!row) { row = { email: e, name: "", roles: new Set(), tenants: new Map() }; byEmail.set(e, row); }
    return row;
  };
  const addTenant = (row, tenantId) => {
    if (!row || !tenantId) return;
    if (!row.tenants.has(tenantId)) row.tenants.set(tenantId, tenantName[tenantId] || null);
  };

  // Owners.
  for (const d of tenantsSnap.docs) {
    const t = d.data() || {};
    const row = upsert(t.email || t.ownerEmail);
    if (row) { row.roles.add("owner"); addTenant(row, d.id); if (!row.name && t.ownerName) row.name = t.ownerName; }
  }

  // Team members.
  const teamSnap = await adminDb.collectionGroup("team").limit(5000).get();
  for (const d of teamSnap.docs) {
    const tenantId = d.ref.parent.parent?.id || null;
    const data = d.data() || {};
    const row = upsert(data.email);
    if (row) { row.roles.add("team"); addTenant(row, tenantId); if (!row.name && data.name) row.name = data.name; }
  }

  // Registered agents only (the counting rule — contacts/invites are not users).
  const agentsSnap = await adminDb.collectionGroup("agents").limit(8000).get();
  for (const d of agentsSnap.docs) {
    const data = d.data() || {};
    if (portalStatusOf(data) !== PORTAL_STATUS.REGISTERED) continue;
    const tenantId = d.ref.parent.parent?.id || null;
    const row = upsert(data.email);
    if (row) { row.roles.add("agent"); addTenant(row, tenantId); if (!row.name && (data.name || data.fullName)) row.name = data.name || data.fullName; }
  }

  const identities = [...byEmail.values()];
  const authByEmail = await enrichAuthByEmail(identities.map((r) => r.email));

  let rows = identities.map((r) => {
    const auth = authByEmail[r.email] || null;
    return {
      email: r.email,
      name: r.name || null,
      roles: [...r.roles],
      tenants: [...r.tenants.entries()].map(([tenantId, businessName]) => ({ tenantId, businessName })),
      tenantCount: r.tenants.size,
      emailVerified: auth ? auth.emailVerified : null,
      lastLoginAtMs: auth ? auth.lastLoginAtMs : null,
      lastLoginAt: auth && auth.lastLoginAtMs ? new Date(auth.lastLoginAtMs).toISOString() : null,
      accountStatus: auth ? (auth.disabled ? "suspended" : "active") : null,
    };
  });

  if (q) rows = rows.filter((r) => `${r.name || ""} ${r.email}`.toLowerCase().includes(q));
  if (fRole) rows = rows.filter((r) => r.roles.includes(fRole));

  const cmp = {
    name:      (a, b) => String(a.name || "").localeCompare(String(b.name || "")),
    email:     (a, b) => a.email.localeCompare(b.email),
    lastLogin: (a, b) => (a.lastLoginAtMs || 0) - (b.lastLoginAtMs || 0),
  }[sort] || null;
  if (cmp) rows = rows.slice().sort((a, b) => cmp(a, b) * dir);

  const summary = {
    total: identities.length,
    owners: rows.filter((r) => r.roles.includes("owner")).length,
    teamMembers: rows.filter((r) => r.roles.includes("team")).length,
    agents: rows.filter((r) => r.roles.includes("agent")).length,
    registered: rows.filter((r) => r.accountStatus != null).length,
  };

  return Response.json({ rows, total: rows.length, summary });
}
