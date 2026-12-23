import crypto from "crypto";
import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin, isFreshlyVerified } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { logAdminAction } from "@/lib/auditLog";
import { normalizeEmail, agentDocKey } from "@/lib/agentIdentity";
import {
  SUPPORT_TTL_MS, SUPPORT_FRESH_2FA_MS, SUPPORT_MODES,
  normalizeMode, isSessionActive, sessionRemainingMs, maskEmail, toMs,
} from "@/lib/supportSession";

export const dynamic = "force-dynamic";

const COLLECTION = "_supportSessions";

function publicSession(s, now = Date.now()) {
  return {
    sessionId: s.id,
    mode: s.mode,
    tenantId: s.tenantId,
    businessName: s.businessName || null,
    agentEmail: s.agentEmail || null,
    agentName: s.agentName || null,
    readOnly: true,
    createdAt: s.createdAt || null,
    expiresAt: s.expiresAt || null,
    remainingMs: sessionRemainingMs(s, now),
  };
}

// GET /api/superadmin/support — the caller's current active support session, if
// any (so the viewer can rehydrate after a reload). Read-only.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;
  if (!gate.admin.isOwner) return Response.json({ error: "Support Mode is Platform Owner only." }, { status: 403 });

  const now = Date.now();
  const snap = await adminDb.collection(COLLECTION)
    .where("adminUid", "==", gate.admin.uid)
    .where("endedAt", "==", null)
    .limit(10).get();

  const active = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => isSessionActive(s, now))
    .sort((a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0));

  return Response.json({ session: active[0] ? publicSession(active[0], now) : null });
}

// POST /api/superadmin/support — mint a read-only support session.
// Platform Owner + FRESH 2FA only. Body: { mode, tenantId, agentEmail? }.
export async function POST(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;
  if (!gate.admin.isOwner) {
    return Response.json({ error: "Support Mode is Platform Owner only." }, { status: 403 });
  }
  // Fresh second factor — an old but still-open session cannot enter Support Mode.
  if (!(await isFreshlyVerified(req, SUPPORT_FRESH_2FA_MS))) {
    return Response.json({
      error: "A fresh verification is required to start Support Mode.",
      freshRequired: true,
    }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const mode = normalizeMode(body.mode);
  const tenantId = String(body.tenantId || "").trim();
  if (!mode) return Response.json({ error: "mode must be 'business' or 'agent'." }, { status: 400 });
  if (!tenantId) return Response.json({ error: "tenantId is required." }, { status: 400 });

  // The tenant must exist — a session is always scoped to exactly one tenant
  // (this is how isolation is preserved for every downstream read).
  const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
  if (!tenantSnap.exists) return Response.json({ error: "Tenant not found." }, { status: 404 });
  const tenant = tenantSnap.data() || {};
  const businessName = tenant.businessName || tenant.name || tenantId;

  let agentEmail = null, agentName = null;
  if (mode === SUPPORT_MODES.AGENT) {
    agentEmail = normalizeEmail(body.agentEmail);
    if (!agentEmail) return Response.json({ error: "agentEmail is required to view as an agent." }, { status: 400 });
    // The agent record must exist WITHIN this tenant — never cross a boundary.
    const agentSnap = await adminDb.collection("tenants").doc(tenantId)
      .collection("agents").doc(agentDocKey(agentEmail)).get();
    if (!agentSnap.exists) {
      return Response.json({ error: "No agent record for that email in this tenant." }, { status: 404 });
    }
    agentName = agentSnap.data()?.name || agentSnap.data()?.fullName || null;
  }

  const now = Date.now();
  const id = crypto.randomUUID();
  const doc = {
    id,
    adminUid: gate.admin.uid,
    adminEmail: gate.admin.email || null,
    mode,
    tenantId,
    businessName,
    agentEmail,
    agentName,
    readOnly: true,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SUPPORT_TTL_MS).toISOString(),
    endedAt: null,
  };
  await adminDb.collection(COLLECTION).doc(id).set(doc);

  await logAdminAction({
    action: "support.start",
    actor: { email: gate.admin.email, uid: gate.admin.uid },
    target: { tenantId, mode, agentEmail: agentEmail ? maskEmail(agentEmail) : null },
    details: { businessName, readOnly: true, expiresAt: doc.expiresAt, ttlMinutes: SUPPORT_TTL_MS / 60000 },
    req,
  });

  return Response.json({ ok: true, session: publicSession(doc, now) });
}

// DELETE /api/superadmin/support — end the caller's support session early.
// Body: { sessionId }.
export async function DELETE(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;
  if (!gate.admin.isOwner) return Response.json({ error: "Support Mode is Platform Owner only." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const sessionId = String(body.sessionId || "").trim();
  if (!sessionId) return Response.json({ error: "sessionId is required." }, { status: 400 });

  const ref = adminDb.collection(COLLECTION).doc(sessionId);
  const snap = await ref.get();
  if (!snap.exists) return Response.json({ ok: true, alreadyEnded: true });
  const s = snap.data() || {};
  // A session can only be ended by the admin who owns it.
  if (s.adminUid !== gate.admin.uid) {
    return Response.json({ error: "Not your session." }, { status: 403 });
  }
  if (!s.endedAt) {
    await ref.set({ endedAt: new Date().toISOString() }, { merge: true });
    await logAdminAction({
      action: "support.end",
      actor: { email: gate.admin.email, uid: gate.admin.uid },
      target: { tenantId: s.tenantId, mode: s.mode, agentEmail: s.agentEmail ? maskEmail(s.agentEmail) : null },
      details: { businessName: s.businessName || null },
      req,
    });
  }
  return Response.json({ ok: true });
}
