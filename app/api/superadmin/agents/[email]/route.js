import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import {
  normalizeEmail, portalStatusOf, higherStatus, customerPortalStatus,
  PORTAL_STATUS,
} from "@/lib/agentIdentity";
import { sanitizeEmail } from "@/lib/customerDedupe";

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
//
// Robustness (why this never returns an empty body):
//   • The whole handler is wrapped so it ALWAYS returns JSON — a thrown error
//     yields a 500 with an {error} body, never an empty response that would make
//     the client's `await res.json()` fail with "unexpected end of data".
//   • The identity is resolved by the SAME unindexed collection-group scan the
//     list route uses, then matched in-app on the CANONICAL (mailto-stripped,
//     lowercased) email — so a stored `mailto:` prefix or a differently-cased
//     address still resolves, and no collection-group composite index is needed.
export async function GET(req, { params }) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  // Canonical match key: mailto-stripped + lowercased. Matches however the agent
  // doc stored its own `email` field (clean, mailto:, or mixed case).
  const raw = decodeURIComponent(params.email || "");
  const email = sanitizeEmail(raw);
  if (!email) return Response.json({ error: "Email required" }, { status: 400 });

  try {
    // Scan agent docs across all tenants (no equality filter → no index needed),
    // then keep the docs whose canonical email matches this identity.
    const allAgents = await adminDb.collectionGroup("agents").limit(8000).get();
    const matched = allAgents.docs.filter((d) => sanitizeEmail((d.data() || {}).email) === email);

    if (!matched.length) {
      return Response.json(
        { error: "No agent record found for this email.", email },
        { status: 404 },
      );
    }

    // Shared Firebase-Auth identity (one per email, if registered anywhere).
    // enrichAuthByEmail never throws; look up the canonical email.
    const authMap = await enrichAuthByEmail([email]);
    const auth = authMap[email] || null;

    const now = Date.now();
    let profile = { fullName: "", phone: "", brokerage: "" };
    let portalStatus = PORTAL_STATUS.CONTACT_ONLY;
    const associations = [];
    const invitationHistory = [];
    const recentActivity = [];

    // Every raw email variant seen on the matched docs (for booking lookups that
    // key off the stored client email — handles mailto:/case drift there too).
    const emailVariants = new Set([email]);
    for (const d of matched) {
      const e = String((d.data() || {}).email || "").trim();
      if (e) emailVariants.add(e);
    }

    for (const d of matched) {
      const tenantId = d.ref.parent.parent?.id || null;
      if (!tenantId) continue;
      const data = d.data() || {};

      let businessName = tenantId;
      try {
        const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
        const t = tenantSnap.data() || {};
        businessName = t.businessName || t.name || tenantId;
      } catch { /* tenant doc unreadable — fall back to id */ }

      const status = portalStatusOf(data);
      portalStatus = higherStatus(portalStatus, status);

      if (!profile.fullName && (data.name || data.fullName)) profile.fullName = data.name || data.fullName;
      if (!profile.phone && data.phone) profile.phone = data.phone;
      if (!profile.brokerage && (data.company || data.brokerage)) profile.brokerage = data.company || data.brokerage;

      // Exact per-tenant booking count. Query each raw email variant; dedupe by
      // booking id so a doc matched under two variants is counted once.
      let bookingCount = 0;
      const seenBookings = new Set();
      for (const variant of emailVariants) {
        try {
          const bSnap = await adminDb.collection("tenants").doc(tenantId)
            .collection("bookings").where("clientEmail", "==", variant).limit(500).get();
          bSnap.docs.forEach((b) => {
            if (seenBookings.has(b.id)) return;
            seenBookings.add(b.id);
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
        } catch { /* missing index / field — fall back to denormalized below */ }
      }
      bookingCount = seenBookings.size;
      if (!bookingCount) bookingCount = Number(data.totalOrders) || 0;

      // Galleries linked to this agent, matched on the common email fields using
      // the CANONICAL comparison (so mailto:/case variants still match).
      let galleryCount = 0;
      try {
        const gSnap = await adminDb.collection("tenants").doc(tenantId).collection("galleries").limit(500).get();
        gSnap.docs.forEach((g) => {
          const gd = g.data() || {};
          const ge = [gd.clientEmail, gd.agentEmail, gd.email].map((x) => sanitizeEmail(x));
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
  } catch (err) {
    // ALWAYS return JSON — never an empty body. This is what prevents the
    // client-side "JSON.parse: unexpected end of data" on the drawer.
    console.error("[superadmin/agents/[email]] failed:", err);
    return Response.json(
      { error: "Failed to load agent detail.", detail: String(err?.message || err), email },
      { status: 500 },
    );
  }
}
