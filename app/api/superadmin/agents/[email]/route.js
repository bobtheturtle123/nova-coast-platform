import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import {
  normalizeEmail, portalStatusOf, higherStatus, customerPortalStatus,
  PORTAL_STATUS,
} from "@/lib/agentIdentity";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const toMs = (v) => {
  if (!v) return null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") { try { return v.toDate().getTime(); } catch { return null; } }
  if (typeof v.seconds === "number") return v.seconds * 1000;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
};
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

// GET /api/superadmin/agents/<email>
// Detail for the agent drawer. READ-ONLY. Returns profile, per-tenant
// associations with exact booking/gallery counts, auth status (verified /
// last-login / disabled — NEVER tokens or passwords), invitation history (which
// tenants minted a portal link and when), and recent cross-tenant activity.
export async function GET(req, { params }) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const email = normalizeEmail(decodeURIComponent(params.email || ""));
  if (!email) return Response.json({ error: "Email required" }, { status: 400 });

  // Every tenant association for this identity (deduped by the shared email key).
  const assocSnap = await adminDb.collectionGroup("agents").where("email", "==", email).limit(200).get();
  if (assocSnap.empty) return Response.json({ error: "No agent record found for this email." }, { status: 404 });

  // Shared Firebase-Auth identity (one per email, if registered anywhere).
  const auth = (await enrichAuthByEmail([email]))[email] || null;

  const now = Date.now();
  let profile = { fullName: "", phone: "", brokerage: "" };
  let portalStatus = PORTAL_STATUS.CONTACT_ONLY;
  const associations = [];
  const invitationHistory = [];
  const recentActivity = [];

  for (const d of assocSnap.docs) {
    const tenantId = d.ref.parent.parent?.id || null;
    if (!tenantId) continue;
    const data = d.data() || {};
    const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
    const t = tenantSnap.data() || {};
    const businessName = t.businessName || t.name || tenantId;

    const status = portalStatusOf(data);
    portalStatus = higherStatus(portalStatus, status);

    if (!profile.fullName && (data.name || data.fullName)) profile.fullName = data.name || data.fullName;
    if (!profile.phone && data.phone) profile.phone = data.phone;
    if (!profile.brokerage && (data.company || data.brokerage)) profile.brokerage = data.company || data.brokerage;

    // Exact per-tenant booking + gallery counts for this email.
    let bookingCount = 0, galleryCount = 0;
    try {
      const bSnap = await adminDb.collection("tenants").doc(tenantId)
        .collection("bookings").where("clientEmail", "==", email).limit(500).get();
      bookingCount = bSnap.size;
      bSnap.docs.forEach((b) => {
        const bd = b.data() || {};
        const atMs = toMs(bd.date) ?? toMs(bd.createdAt);
        recentActivity.push({
          type: "booking", tenantId, businessName,
          bookingId: b.id,
          address: bd.propertyAddress || bd.address || bd.title || null,
          status: bd.status || null,
          atMs, at: iso(atMs),
        });
      });
    } catch { /* missing index / field — fall back to denormalized */ }
    if (!bookingCount) bookingCount = Number(data.totalOrders) || 0;

    try {
      // Galleries linked to this agent, matched on the common email fields.
      const gSnap = await adminDb.collection("tenants").doc(tenantId).collection("galleries").limit(500).get();
      gSnap.docs.forEach((g) => {
        const gd = g.data() || {};
        const ge = [gd.clientEmail, gd.agentEmail, gd.email].map((x) => normalizeEmail(x));
        if (ge.includes(email)) {
          galleryCount += 1;
          const atMs = toMs(gd.deliveredAt) ?? toMs(gd.createdAt);
          recentActivity.push({
            type: "gallery", tenantId, businessName,
            galleryId: g.id,
            title: gd.title || gd.address || null,
            atMs, at: iso(atMs),
          });
        }
      });
    } catch { /* ignore */ }

    associations.push({
      tenantId, businessName, portalStatus: status,
      bookingCount, galleryCount,
      hasAccount: data.hasAccount === true,
      invited: !!data.accessToken || status === PORTAL_STATUS.INVITED,
      registeredAtMs: toMs(data.firstOrderAt) ?? toMs(data.createdAt),
    });

    // Invitation history — report THAT a link was minted and when, never the token.
    if (data.accessToken || data.invitedAt || data.portalInvitedAt) {
      const invitedMs = toMs(data.invitedAt) ?? toMs(data.portalInvitedAt) ?? toMs(data.accessTokenCreatedAt);
      invitationHistory.push({
        tenantId, businessName,
        invitedAtMs: invitedMs, invitedAt: iso(invitedMs),
        accepted: data.hasAccount === true,
      });
    }
  }

  recentActivity.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

  const customerStatus = customerPortalStatus(
    { hasAccount: portalStatus === PORTAL_STATUS.REGISTERED, accessToken: portalStatus === PORTAL_STATUS.INVITED },
    auth, { now },
  );

  return Response.json({
    email,
    profile,
    portalStatus,
    customerStatus,
    // Auth truth — non-secret metadata only. Never a token, password, or secret.
    auth: auth ? {
      exists: true,
      emailVerified: auth.emailVerified,
      disabled: auth.disabled,
      accountStatus: auth.disabled ? "suspended" : "active",
      lastLoginAtMs: auth.lastLoginAtMs, lastLoginAt: iso(auth.lastLoginAtMs),
      creationAtMs: auth.creationAtMs, creationAt: iso(auth.creationAtMs),
    } : { exists: false },
    associations,
    businessCount: associations.length,
    bookingCount: associations.reduce((s, a) => s + a.bookingCount, 0),
    galleryCount: associations.reduce((s, a) => s + a.galleryCount, 0),
    invitationHistory,
    recentActivity: recentActivity.slice(0, 25),
  });
}
