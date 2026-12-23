import { resolveAdmin, isSuperAdminVerified } from "@/lib/superadmin";
import { ROLE_LABELS } from "@/lib/adminRoles";

export const dynamic = "force-dynamic";

// GET /api/superadmin/me
// Server-side authorization + role/capability resolution for the superadmin UI.
// Honors the FULL model (owner allowlist OR stored _platformAdmins role) via
// resolveAdmin — NOT a client-side email comparison. The client layout uses the
// returned caps only to decide which nav/pages to render; 2FA and per-route
// requireAdmin(cap) still enforce every action server-side.
export async function GET(req) {
  const admin = await resolveAdmin(req);
  if (!admin) return Response.json({ authorized: false }, { status: 403 });
  if (admin.status !== "active") {
    return Response.json({ authorized: false, suspended: true }, { status: 403 });
  }
  const verified = await isSuperAdminVerified(req);
  return Response.json({
    authorized: true,
    email: admin.email || null,
    uid: admin.uid || null,
    role: admin.role,
    roleLabel: ROLE_LABELS[admin.role] || admin.role,
    isOwner: !!admin.isOwner,
    caps: [...admin.caps],
    verified,
  });
}
