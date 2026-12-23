import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin, ADMINS_COLLECTION } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { listAuditLogs } from "@/lib/auditLog";

export const dynamic = "force-dynamic";

// GET /api/superadmin/admins/[uid]/audit
// Audit history for a single administrator: actions they performed (actorUid)
// plus management actions taken against them (target.uid). Owner-only.
export async function GET(req, { params }) {
  const gate = await requireAdmin(req, CAPS.ADMINS_MANAGE);
  if (!gate.ok) return gate.response;

  const uid = params?.uid;
  if (!uid) return Response.json({ error: "uid required" }, { status: 400 });

  try {
    const snap = await adminDb.collection(ADMINS_COLLECTION).doc(uid).get();
    const email = snap.exists ? (snap.data().email || null) : null;

    // Actions this admin performed (filtered server-side by actorUid).
    const byThem = await listAuditLogs({ limit: 500, actorUid: uid });

    // Management actions taken against this admin (target.uid === uid). These
    // are not indexable, so filter the recent window in memory.
    const all = await listAuditLogs({ limit: 500 });
    const aboutThem = all.ok
      ? all.rows.filter((r) => r.target && typeof r.target === "object" && r.target.uid === uid)
      : [];

    return Response.json({
      uid,
      email,
      performed: byThem.ok ? byThem.rows : [],
      received: aboutThem,
      errors: {
        performed: byThem.ok ? null : byThem.error,
        received: all.ok ? null : all.error,
      },
    });
  } catch (err) {
    console.error("[superadmin/admins/[uid]/audit GET] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
