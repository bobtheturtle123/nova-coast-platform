import { getSuperAdminCtx } from "@/lib/superadmin";

// GET /api/superadmin/me
// Server-side authorization check for the superadmin UI gate. Honors the FULL
// authorization model (email allowlist OR role claim + UID allowlist) via
// getSuperAdminCtx — NOT a client-side email comparison. The client layout uses
// this only to decide whether to render the shell; 2FA (SuperadminMfaGate) and
// per-route isSuperAdminVerified still protect all actual data.
export async function GET(req) {
  const ctx = await getSuperAdminCtx(req);
  if (!ctx) return Response.json({ authorized: false }, { status: 403 });
  return Response.json({
    authorized: true,
    email: ctx.email || null,
    uid: ctx.uid || null,
  });
}
