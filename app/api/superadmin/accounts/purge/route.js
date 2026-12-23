import { requireAdmin, isFreshlyVerified } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { computePurgeDryRun, assertPurgeAllowed, purgeTenant, purgeConfirmationPhrase } from "@/lib/tenantLifecycle";
import { adminDb } from "@/lib/firebase-admin";

// POST /api/superadmin/accounts/purge  — PERMANENT, GATED DELETION.
//
// Every gate must pass, in order:
//   1. Owner-only (reserved DESTRUCTIVE capability — un-escalatable to any other role).
//   2. FRESH 2FA: the second factor must have been completed within 10 minutes,
//      not merely an open session.
//   3. Typed confirmation exactly matching `DELETE <business name>`.
//   4. The account is not protected, has no blockers, is archived, and is past
//      the 30-day recovery window (all re-validated inside purgeTenant).
//
// Preserves financial / Stripe / audit records. Deletes the Firestore subtree,
// R2 objects, and tenant-EXCLUSIVE Auth users (never shared users).
export async function POST(req) {
  // Reserved cap → owner-only by construction (effectiveCaps strips it for all
  // other roles). require2fa also guarantees an open 2FA session.
  const gate = await requireAdmin(req, CAPS.DESTRUCTIVE);
  if (!gate.ok) return gate.response;

  // Defense in depth: this endpoint is owner-only even beyond the reserved cap.
  if (!gate.admin.isOwner) {
    return Response.json({ error: "Only the Platform Owner may authorize a permanent purge." }, { status: 403 });
  }

  // Stronger than an open session: require a FRESH second factor.
  if (!(await isFreshlyVerified(req))) {
    return Response.json({ error: "Re-verify two-step verification (within the last 10 minutes) before purging.", code: "fresh_2fa_required" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const { tenantId, confirmation } = body;
  if (!tenantId) return Response.json({ error: "tenantId required" }, { status: 400 });

  // Validate the confirmation phrase up front for a clean error.
  const snap = await adminDb.collection("tenants").doc(tenantId).get();
  if (!snap.exists) return Response.json({ error: "Tenant not found" }, { status: 404 });
  const expected = purgeConfirmationPhrase({ id: snap.id, ...snap.data() });
  if (String(confirmation || "").trim() !== expected) {
    return Response.json({ error: `Confirmation text must exactly match: ${expected}`, expected }, { status: 400 });
  }

  // Re-run the dry-run and refuse if anything blocks.
  const dr = await computePurgeDryRun(tenantId);
  try { assertPurgeAllowed(dr); }
  catch (e) { return Response.json({ error: e.message, blockers: e.blockers || [] }, { status: 409 }); }

  const result = await purgeTenant({ tenantId, actor: gate.admin, req, confirmation, dryRun: dr });
  if (!result.ok) return Response.json({ error: result.error, blockers: result.blockers || [] }, { status: 409 });

  return Response.json(result);
}
