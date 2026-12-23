import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import {
  accountOf, isPayingTenant, CLASSIFICATION, ACCOUNT_STATE,
} from "@/lib/accountClassification";
import {
  mergeAgentIdentities, countIdentities, normalizeEmail, PORTAL_STATUS,
} from "@/lib/agentIdentity";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/superadmin/platform-metrics
// SuperAdmin analytics. READ-ONLY. Each metric is computed and labeled
// SEPARATELY. Test / demo / internal / complimentary / trialing accounts are
// EXCLUDED from the "paying / active-business" figures (reusing isPayingTenant +
// classification) while their infrastructure footprint is retained elsewhere
// (the storage report already sums every tenant's bytes). This endpoint does NOT
// touch MRR actuals — it reports counts only.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.FINANCE_VIEW);
  if (!gate.ok) return gate.response;

  const now = Date.now();
  const tenantsSnap = await adminDb.collection("tenants").limit(1000).get();

  let activeBusinesses = 0, payingBusinesses = 0, internalBusinesses = 0;
  let testBusinesses = 0, demoBusinesses = 0, archivedBusinesses = 0, suspendedBusinesses = 0;
  let totalBookings = 0, totalGalleries = 0;

  for (const d of tenantsSnap.docs) {
    const t = { id: d.id, ...d.data() };
    const acct = accountOf(t);

    if (acct.state === ACCOUNT_STATE.ARCHIVED) archivedBusinesses += 1;
    if (acct.state === ACCOUNT_STATE.SUSPENDED) suspendedBusinesses += 1;
    if (acct.classification === CLASSIFICATION.INTERNAL) internalBusinesses += 1;
    if (acct.classification === CLASSIFICATION.TEST) testBusinesses += 1;
    if (acct.classification === CLASSIFICATION.DEMO) demoBusinesses += 1;

    // "Active photography business" = a real (non-test, non-demo) business that
    // is not archived. Internal (Nova Coast) counts as a real active business.
    const isReal = acct.classification !== CLASSIFICATION.TEST && acct.classification !== CLASSIFICATION.DEMO;
    if (isReal && acct.state === ACCOUNT_STATE.ACTIVE) activeBusinesses += 1;

    if (isPayingTenant(t)) payingBusinesses += 1;

    try { totalBookings += (await d.ref.collection("bookings").count().get()).data().count; } catch {}
    try { totalGalleries += (await d.ref.collection("galleries").count().get()).data().count; } catch {}
  }

  // Agents (deduped by email; honors the counting rule).
  const tenantName = {};
  tenantsSnap.docs.forEach((d) => { tenantName[d.id] = d.data()?.businessName || d.data()?.name || null; });

  const agentsSnap = await adminDb.collectionGroup("agents").limit(8000).get();
  const associations = [];
  for (const d of agentsSnap.docs) {
    const tenantId = d.ref.parent.parent?.id || null;
    if (!tenantId) continue;
    const data = d.data() || {};
    associations.push({ email: data.email || "", tenantId, businessName: tenantName[tenantId] || null, doc: data });
  }
  const identities = mergeAgentIdentities(associations);
  const registeredEmails = identities.filter((r) => r.portalStatus === PORTAL_STATUS.REGISTERED).map((r) => r.email);
  const agentAuth = await enrichAuthByEmail(registeredEmails);
  const agentCounts = countIdentities(identities, { authByEmail: agentAuth, now });

  // Registered team members (team docs that resolve to a real Auth identity).
  const teamSnap = await adminDb.collectionGroup("team").limit(5000).get();
  const teamEmails = new Set();
  teamSnap.docs.forEach((d) => { const e = normalizeEmail(d.data()?.email); if (e) teamEmails.add(e); });
  const teamAuth = await enrichAuthByEmail([...teamEmails]);
  const registeredTeamMembers = [...teamEmails].filter((e) => teamAuth[e]).length;

  return Response.json({
    generatedAt: new Date().toISOString(),
    note:
      "Counts only. Test and demo accounts are excluded from active/paying business figures; their " +
      "infrastructure cost is retained in the storage report. 'Registered agents' counts only genuine " +
      "portal accounts (a Firebase-Auth identity exists) — invited contacts and customer records are " +
      "reported separately and never counted as registered.",
    businesses: {
      activePhotographyBusinesses: activeBusinesses,
      payingBusinesses,
      internalBusinesses,
      testBusinesses,
      demoBusinesses,
      archivedBusinesses,
      suspendedBusinesses,
      totalTenants: tenantsSnap.size,
    },
    agents: {
      registeredAgents: agentCounts.registered,
      monthlyActiveAgents: agentCounts.monthlyActive,
      pendingInvitations: agentCounts.invited,
      contactOnlyRecords: agentCounts.contactOnly,
      suspendedAgents: agentCounts.suspended,
    },
    team: {
      registeredTeamMembers,
      totalTeamIdentities: teamEmails.size,
    },
    content: {
      totalBookings,
      totalGalleries,
    },
  });
}
