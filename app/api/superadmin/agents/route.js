import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import {
  mergeAgentIdentities, countIdentities, normalizeEmail,
  PORTAL_STATUS, CUSTOMER_PORTAL_STATUS, customerPortalStatus,
} from "@/lib/agentIdentity";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/superadmin/agents
// Cross-tenant real-estate agent / client-portal directory. READ-ONLY.
//
// Distinguishes genuine REGISTERED portal accounts (a Firebase-Auth identity
// exists) from merely INVITED contacts and plain CONTACT-ONLY customer records,
// and dedupes a multi-tenant agent to ONE identity row by normalized email — so
// the shared auth identity is never duplicated and a contact is never miscounted
// as a registered agent (see lib/agentIdentity.js for the counting rule).
//
// Enrichment (email-verified, last-login, disabled) comes from Firebase Auth,
// fetched in batches over the REGISTERED emails only. No passwords/tokens/secrets
// are ever read or returned.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const q        = (url.searchParams.get("q") || "").trim().toLowerCase();
  const fStatus  = url.searchParams.get("status") || "";        // registered|invited|contact_only
  const fVerif   = url.searchParams.get("verified") || "";       // yes|no
  const fTenant  = url.searchParams.get("tenant") || "";         // tenantId
  const sort     = url.searchParams.get("sort") || "registeredAt"; // name|email|registeredAt|lastLogin|bookings|galleries
  const dir      = url.searchParams.get("dir") === "asc" ? 1 : -1;
  const page     = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const pageSize = Math.min(200, Math.max(10, Number(url.searchParams.get("pageSize")) || 50));

  // Tenant id → business name, for labeling associations.
  const tenantsSnap = await adminDb.collection("tenants").limit(1000).get();
  const tenantName = {};
  tenantsSnap.docs.forEach((d) => { tenantName[d.id] = d.data()?.businessName || d.data()?.name || null; });

  // Every agent doc across every tenant. Bounded; dataset is mostly test tenants.
  const agentsSnap = await adminDb.collectionGroup("agents").limit(8000).get();

  const toMs = (v) => {
    if (!v) return null;
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.toDate === "function") { try { return v.toDate().getTime(); } catch { return null; } }
    if (typeof v.seconds === "number") return v.seconds * 1000;
    const ms = new Date(v).getTime();
    return Number.isFinite(ms) ? ms : null;
  };

  const associations = [];
  for (const d of agentsSnap.docs) {
    const tenantId = d.ref.parent.parent?.id || null;
    if (!tenantId) continue;
    const data = d.data() || {};
    associations.push({
      email: data.email || "",
      tenantId,
      businessName: tenantName[tenantId] || null,
      doc: data,
      bookingCount: Number(data.totalOrders) || 0,
      galleryCount: Number(data.totalGalleries) || 0,  // denormalized if present
      createdAtMs: toMs(data.firstOrderAt) ?? toMs(data.createdAt),
    });
  }

  const identities = mergeAgentIdentities(associations);

  // Enrich ONLY the registered emails against Firebase Auth (counting rule: a
  // contact-only / invited record is not an account, so we don't look it up).
  const registeredEmails = identities
    .filter((r) => r.portalStatus === PORTAL_STATUS.REGISTERED)
    .map((r) => r.email);
  const authByEmail = await enrichAuthByEmail(registeredEmails);

  const now = Date.now();
  let rows = identities.map((r) => {
    const auth = authByEmail[r.email] || null;
    return {
      email: r.email,
      fullName: r.fullName || null,
      phone: r.phone || null,
      brokerage: r.brokerage || null,
      businesses: r.tenantAssociations.map((a) => ({
        tenantId: a.tenantId, businessName: a.businessName, portalStatus: a.portalStatus,
      })),
      businessCount: r.tenantAssociations.length,
      portalStatus: r.portalStatus,                       // registered|invited|contact_only
      customerStatus: customerPortalStatus(               // registered→active/inactive/suspended
        { hasAccount: r.portalStatus === PORTAL_STATUS.REGISTERED, accessToken: r.portalStatus === PORTAL_STATUS.INVITED },
        auth, { now },
      ),
      emailVerified: auth ? auth.emailVerified : null,    // null = not an auth account
      registeredAtMs: r.registeredAtMs,
      registeredAt: r.registeredAtMs ? new Date(r.registeredAtMs).toISOString() : null,
      lastLoginAtMs: auth ? auth.lastLoginAtMs : null,
      lastLoginAt: auth && auth.lastLoginAtMs ? new Date(auth.lastLoginAtMs).toISOString() : null,
      bookingCount: r.bookingCount,
      galleryCount: r.galleryCount,
      accountStatus: auth ? (auth.disabled ? "suspended" : "active") : null, // null = no auth account
      _tenantIds: r.tenantAssociations.map((a) => a.tenantId),
    };
  });

  // Filter.
  if (q) rows = rows.filter((r) =>
    `${r.fullName || ""} ${r.email} ${r.brokerage || ""} ${r.phone || ""}`.toLowerCase().includes(q));
  if (fStatus) rows = rows.filter((r) => r.portalStatus === fStatus);
  if (fVerif === "yes") rows = rows.filter((r) => r.emailVerified === true);
  if (fVerif === "no") rows = rows.filter((r) => r.emailVerified !== true);
  if (fTenant) rows = rows.filter((r) => r._tenantIds.includes(fTenant));

  // Sort.
  const cmp = {
    name:         (a, b) => String(a.fullName || "").localeCompare(String(b.fullName || "")),
    email:        (a, b) => a.email.localeCompare(b.email),
    registeredAt: (a, b) => (a.registeredAtMs || 0) - (b.registeredAtMs || 0),
    lastLogin:    (a, b) => (a.lastLoginAtMs || 0) - (b.lastLoginAtMs || 0),
    bookings:     (a, b) => a.bookingCount - b.bookingCount,
    galleries:    (a, b) => a.galleryCount - b.galleryCount,
  }[sort] || null;
  if (cmp) rows = rows.slice().sort((a, b) => cmp(a, b) * dir);

  // Summary honors the counting rule (contact-only never counted as registered).
  const summary = countIdentities(identities, { authByEmail, now });

  const total = rows.length;
  const start = (page - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize).map(({ _tenantIds, ...r }) => r);

  return Response.json({
    rows: pageRows, total, page, pageSize, summary,
    note:
      "Booking count is the denormalized per-tenant order count summed across a person's tenants. " +
      "Gallery count is denormalized where available; the detail view computes exact per-tenant figures. " +
      "Email verification / last login / account status come from Firebase Auth and are null for records " +
      "that are not registered portal accounts.",
  });
}
