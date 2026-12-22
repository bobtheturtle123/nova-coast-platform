import { adminDb } from "@/lib/firebase-admin";
import {
  requireAdmin,
  isOwnerEmail,
  ADMINS_COLLECTION,
} from "@/lib/superadmin";
import {
  CAPS,
  isAssignableRole,
  sanitizeOverrides,
  effectiveCaps,
} from "@/lib/adminRoles";
import { logAdminAction } from "@/lib/auditLog";

export const dynamic = "force-dynamic";

// PATCH /api/superadmin/admins/[uid]
// Change a managed admin's role, custom permissions, and/or status
// (suspend / reactivate). Owner-only; the Owner account can never be modified.
// Body: { role?, customPermissions?, status?: "active"|"suspended" }
export async function PATCH(req, { params }) {
  const gate = await requireAdmin(req, CAPS.ADMINS_MANAGE);
  if (!gate.ok) return gate.response;

  const uid = params?.uid;
  if (!uid) return Response.json({ error: "uid required" }, { status: 400 });

  try {
    const ref = adminDb.collection(ADMINS_COLLECTION).doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return Response.json({ error: "Administrator not found." }, { status: 404 });
    const current = snap.data() || {};

    // Never allow modifying the Platform Owner, and never allow an admin to
    // modify their own record (prevents self-lockout / self-escalation games).
    if (isOwnerEmail(current.email)) {
      return Response.json({ error: "The Platform Owner cannot be modified." }, { status: 403 });
    }
    if (uid === gate.admin.uid) {
      return Response.json({ error: "You cannot modify your own administrator record." }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const update = {};
    const changed = {};

    if (body.role !== undefined) {
      if (!isAssignableRole(body.role)) {
        return Response.json({ error: "Invalid role. Owner cannot be assigned." }, { status: 400 });
      }
      if (body.role !== current.role) { update.role = body.role; changed.role = { from: current.role, to: body.role }; }
    }

    if (body.customPermissions !== undefined) {
      const clean = sanitizeOverrides(body.customPermissions);
      update.customPermissions = clean;
      changed.customPermissions = { from: current.customPermissions || {}, to: clean };
    }

    if (body.status !== undefined) {
      const status = String(body.status);
      if (!["active", "suspended"].includes(status)) {
        return Response.json({ error: "Invalid status." }, { status: 400 });
      }
      if (status !== (current.status || "active")) { update.status = status; changed.status = { from: current.status || "active", to: status }; }
    }

    if (Object.keys(update).length === 0) {
      return Response.json({ ok: true, unchanged: true });
    }

    update.updatedAt = new Date().toISOString();
    await ref.set(update, { merge: true });

    // One precise action per kind of change so the audit trail reads clearly.
    if (changed.role) {
      await logAdminAction({ action: "admin.role_change", actor: gate.admin, target: { uid, email: current.email }, details: changed.role, req });
    }
    if (changed.customPermissions) {
      await logAdminAction({ action: "admin.permissions_change", actor: gate.admin, target: { uid, email: current.email }, details: changed.customPermissions, req });
    }
    if (changed.status) {
      await logAdminAction({ action: changed.status.to === "suspended" ? "admin.suspend" : "admin.reactivate", actor: gate.admin, target: { uid, email: current.email }, details: changed.status, req });
    }

    const next = { ...current, ...update };
    return Response.json({
      ok: true,
      admin: {
        uid,
        email: next.email || null,
        role: next.role,
        status: next.status || "active",
        customPermissions: next.customPermissions || {},
        caps: [...effectiveCaps(next.role, next.customPermissions || {})],
      },
    });
  } catch (err) {
    console.error("[superadmin/admins PATCH] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

// DELETE /api/superadmin/admins/[uid]  — revoke an administrator's access.
// Sets status to "revoked" (kept for audit history) rather than hard-deleting.
export async function DELETE(req, { params }) {
  const gate = await requireAdmin(req, CAPS.ADMINS_MANAGE);
  if (!gate.ok) return gate.response;

  const uid = params?.uid;
  if (!uid) return Response.json({ error: "uid required" }, { status: 400 });

  try {
    const ref = adminDb.collection(ADMINS_COLLECTION).doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return Response.json({ error: "Administrator not found." }, { status: 404 });
    const current = snap.data() || {};

    if (isOwnerEmail(current.email)) {
      return Response.json({ error: "The Platform Owner cannot be revoked." }, { status: 403 });
    }
    if (uid === gate.admin.uid) {
      return Response.json({ error: "You cannot revoke your own access." }, { status: 403 });
    }

    await ref.set({ status: "revoked", revokedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, { merge: true });
    await logAdminAction({ action: "admin.revoke", actor: gate.admin, target: { uid, email: current.email }, details: { role: current.role }, req });

    return Response.json({ ok: true });
  } catch (err) {
    console.error("[superadmin/admins DELETE] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
