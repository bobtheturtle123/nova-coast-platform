import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { classifyTenant, archiveTenant } from "@/lib/tenantLifecycle";
import { logAdminAction } from "@/lib/auditLog";

// POST /api/superadmin/accounts/bulk
// Bulk CLASSIFY or bulk ARCHIVE only. Bulk delete is explicitly refused here —
// permanent purge is per-account, gated, and lives at /accounts/purge.
// Protected accounts are skipped automatically (archive refuses them server-side).
export async function POST(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_EDIT);
  if (!gate.ok) return gate.response;

  const body = await req.json().catch(() => ({}));
  const { op, tenantIds } = body;

  if (op === "purge" || op === "delete") {
    return Response.json({ error: "Bulk deletion is not permitted. Purge each account individually through the gated flow." }, { status: 400 });
  }
  if (!Array.isArray(tenantIds) || tenantIds.length === 0) {
    return Response.json({ error: "tenantIds[] required" }, { status: 400 });
  }
  if (tenantIds.length > 500) {
    return Response.json({ error: "Too many accounts in one batch (max 500)." }, { status: 400 });
  }

  const results = [];
  for (const tenantId of tenantIds) {
    let r;
    if (op === "classify") {
      r = await classifyTenant(tenantId, { classification: body.classification, complimentary: body.complimentary }, gate.admin, req);
    } else if (op === "archive") {
      r = await archiveTenant(tenantId, gate.admin, req);
    } else {
      return Response.json({ error: "Unknown op. Use classify|archive." }, { status: 400 });
    }
    results.push({ tenantId, ok: !!r?.ok, error: r?.ok ? null : (r?.error || "failed") });
  }

  const ok = results.filter((r) => r.ok).length;
  await logAdminAction({
    action: `account.bulk_${op}`,
    actor: gate.admin,
    target: { count: tenantIds.length },
    details: { op, classification: body.classification ?? null, succeeded: ok, failed: results.length - ok },
    req,
  });

  return Response.json({ ok: true, op, succeeded: ok, failed: results.length - ok, results });
}
