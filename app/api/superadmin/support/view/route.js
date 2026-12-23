import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { logAdminAction } from "@/lib/auditLog";
import { accountOf, isPayingTenant } from "@/lib/accountClassification";
import { PLANS } from "@/lib/tenants";
import { normalizeEmail, portalStatusOf } from "@/lib/agentIdentity";
import {
  SUPPORT_HEADER, SUPPORT_MODES, isSessionActive, maskEmail, toMs,
} from "@/lib/supportSession";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const COLLECTION = "_supportSessions";
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

// Resolve + validate the active support session named in the request header.
// Returns the session or an error Response.
async function resolveSession(req, admin) {
  const id = String(req.headers.get(SUPPORT_HEADER) || "").trim();
  if (!id) return { error: Response.json({ error: "No support session." }, { status: 400 }) };
  const snap = await adminDb.collection(COLLECTION).doc(id).get();
  if (!snap.exists) return { error: Response.json({ error: "Support session not found." }, { status: 404 }) };
  const s = { id: snap.id, ...snap.data() };
  if (s.adminUid !== admin.uid) return { error: Response.json({ error: "Not your session." }, { status: 403 }) };
  if (!isSessionActive(s)) return { error: Response.json({ error: "Support session expired.", expired: true }, { status: 410 }) };
  return { session: s };
}

// GET /api/superadmin/support/view — READ-ONLY perspective data for the active
// support session. There is deliberately NO write verb on this route, so
// read-only is enforced by construction. Scoped to the session's single tenant.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;
  if (!gate.admin.isOwner) return Response.json({ error: "Support Mode is Platform Owner only." }, { status: 403 });

  const r = await resolveSession(req, gate.admin);
  if (r.error) return r.error;
  const s = r.session;

  const tenantRef = adminDb.collection("tenants").doc(s.tenantId);
  const tenantSnap = await tenantRef.get();
  if (!tenantSnap.exists) return Response.json({ error: "Tenant no longer exists." }, { status: 404 });
  const t = { id: tenantSnap.id, ...tenantSnap.data() };

  // One audit line per viewer load (the plan requires auditing views, not just
  // the mint). Best-effort — never blocks the read.
  logAdminAction({
    action: "support.view",
    actor: { email: gate.admin.email, uid: gate.admin.uid },
    target: { tenantId: s.tenantId, mode: s.mode, agentEmail: s.agentEmail ? maskEmail(s.agentEmail) : null },
    details: { sessionId: s.id, readOnly: true },
    req,
  }).catch(() => {});

  const common = {
    mode: s.mode,
    readOnly: true,
    tenantId: s.tenantId,
    businessName: t.businessName || t.name || s.tenantId,
    expiresAt: s.expiresAt,
  };

  if (s.mode === SUPPORT_MODES.BUSINESS) {
    const acct = accountOf(t);
    const planKey = t.permanentPlan || t.subscriptionPlan || "solo";
    const plan = PLANS[planKey] || null;

    let usersCount = null, bookingsCount = null, galleriesCount = null, customersCount = null;
    try { usersCount = (await tenantRef.collection("team").count().get()).data().count; } catch {}
    try { bookingsCount = (await tenantRef.collection("bookings").count().get()).data().count; } catch {}
    try { galleriesCount = (await tenantRef.collection("galleries").count().get()).data().count; } catch {}
    try { customersCount = (await tenantRef.collection("agents").count().get()).data().count; } catch {}

    // Recent bookings — read-only snapshot of what the owner would see first.
    const recentBookings = [];
    try {
      const bSnap = await tenantRef.collection("bookings").limit(200).get();
      bSnap.docs.forEach((b) => {
        const bd = b.data() || {};
        const atMs = toMs(bd.date) ?? toMs(bd.createdAt);
        recentBookings.push({
          id: b.id,
          address: bd.propertyAddress || bd.address || bd.title || null,
          client: bd.clientName || null,
          status: bd.status || null,
          atMs, at: iso(atMs),
        });
      });
    } catch {}
    recentBookings.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

    const team = [];
    try {
      const teamSnap = await tenantRef.collection("team").limit(100).get();
      teamSnap.docs.forEach((m) => {
        const md = m.data() || {};
        team.push({ name: md.name || md.displayName || null, role: md.role || null, active: md.active !== false });
      });
    } catch {}

    return Response.json({
      ...common,
      business: {
        businessName: t.businessName || t.name || s.tenantId,
        email: t.email || null,
        ownerName: t.ownerName || null,
        slug: t.slug || null,
        plan: planKey,
        planLabel: plan?.name || planKey,
        subscriptionStatus: t.subscriptionStatus || null,
        classification: acct.classification,
        paying: isPayingTenant(t),
        createdAt: iso(toMs(t.createdAt)),
        counts: { users: usersCount, bookings: bookingsCount, galleries: galleriesCount, customers: customersCount },
      },
      recentBookings: recentBookings.slice(0, 25),
      team,
    });
  }

  // ── Agent perspective (scoped to this one tenant only) ──────────────────────
  const email = normalizeEmail(s.agentEmail);
  const agentSnap = await tenantRef.collection("agents").get();
  let agentDoc = null;
  agentSnap.docs.forEach((d) => {
    if (normalizeEmail(d.data()?.email) === email) agentDoc = { id: d.id, ...d.data() };
  });
  if (!agentDoc) return Response.json({ error: "Agent record not found in this tenant." }, { status: 404 });

  // The agent's bookings in THIS tenant (keyed by clientEmail).
  const bookings = [];
  try {
    const bSnap = await tenantRef.collection("bookings").where("clientEmail", "==", email).limit(200).get();
    bSnap.docs.forEach((b) => {
      const bd = b.data() || {};
      const atMs = toMs(bd.date) ?? toMs(bd.createdAt);
      bookings.push({
        id: b.id,
        address: bd.propertyAddress || bd.address || bd.title || null,
        status: bd.status || null,
        atMs, at: iso(atMs),
      });
    });
  } catch {}
  bookings.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

  // Their galleries in this tenant (matched on the common email fields).
  const galleries = [];
  try {
    const gSnap = await tenantRef.collection("galleries").limit(300).get();
    gSnap.docs.forEach((g) => {
      const gd = g.data() || {};
      const emails = [gd.clientEmail, gd.agentEmail, gd.email].map((x) => normalizeEmail(x));
      if (emails.includes(email)) {
        const atMs = toMs(gd.deliveredAt) ?? toMs(gd.createdAt);
        galleries.push({
          id: g.id,
          title: gd.title || gd.address || null,
          status: gd.status || (gd.deliveredAt ? "delivered" : null),
          atMs, at: iso(atMs),
        });
      }
    });
  } catch {}
  galleries.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

  return Response.json({
    ...common,
    agent: {
      email, // the viewed agent's own address — shown to the owner in-context, never a token/password
      name: agentDoc.name || agentDoc.fullName || null,
      phone: agentDoc.phone || null,
      company: agentDoc.company || agentDoc.brokerage || null,
      portalStatus: portalStatusOf(agentDoc),
      secondaryEmails: Array.isArray(agentDoc.secondaryEmails) ? agentDoc.secondaryEmails : [],
      counts: { bookings: bookings.length, galleries: galleries.length },
    },
    bookings: bookings.slice(0, 50),
    galleries: galleries.slice(0, 50),
  });
}
