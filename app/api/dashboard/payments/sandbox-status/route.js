import { adminAuth } from "@/lib/firebase-admin";
import { assessSandboxConfig } from "@/lib/sandboxGuard";
import { isSuperAdminEmail } from "@/lib/plans";

export const dynamic = "force-dynamic";

// ─────────────────────────────────────────────────────────────────────────────
// SETTINGS → PAYMENTS → SANDBOX DIAGNOSTIC  (spec "PREVIEW ENVIRONMENT SAFETY")
// ─────────────────────────────────────────────────────────────────────────────
// Credential-free safety diagnostic for the migration PREVIEW deployment. It
// reports whether the sandbox guard is active and whether the environment is
// provably a dedicated TEST sandbox (test Stripe keys + a dedicated Firebase
// test project), WITHOUT ever returning a secret, key value, or customer data.
//
// Restricted to authorized administrators (owner/admin role, or a superadmin
// email). Performs NO writes and NO Stripe calls — it only inspects config.
//
// Why this is production-safe: when STRIPE_SANDBOX_GUARD is unset (production and
// every unrelated preview), assessSandboxConfig reports sandboxGuardActive:false
// with paymentsAllowed:true and normal behavior; this route changes nothing.

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    const role = decoded.role || (decoded.memberId ? "member" : "owner");
    return { tenantId: decoded.tenantId, role, email: decoded.email || null };
  } catch { return null; }
}

export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const isAuthorizedAdmin =
    ctx.role === "owner" || ctx.role === "admin" || ctx.role === "superadmin" ||
    isSuperAdminEmail(ctx.email);
  if (!isAuthorizedAdmin) {
    return Response.json(
      { error: "Only an authorized administrator can view the sandbox diagnostic." },
      { status: 403 },
    );
  }

  // assessSandboxConfig returns ONLY non-secret booleans / modes / project ids.
  // It never includes a key value, service-account JSON, or customer info.
  const config = assessSandboxConfig();

  return Response.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    ...config,
  });
}
