import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { classifyDefault, accountOf } from "@/lib/accountClassification";
import { logAdminAction } from "@/lib/auditLog";

// POST /api/superadmin/accounts/seed  — one-time, IDEMPOTENT classification seed.
//
// Stamps the default classification on every tenant that has never been
// triaged (no stored account.classification). Writes ONLY `account.*` fields —
// never touches storage, billing, bookings, or any other data. Re-running is a
// no-op for already-classified accounts.
//
// Defaults (see lib/accountClassification.classifyDefault):
//   • Protected accounts (Nova Coast Media / owner) → INTERNAL + complimentary.
//   • Everything else → TEST.
//
// Preview-only by intent. Pass ?dry=1 to see what WOULD be stamped without writing.
export async function POST(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_EDIT);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";

  const snap = await adminDb.collection("tenants").orderBy("createdAt", "desc").limit(500).get();

  let stamped = 0, skipped = 0;
  const preview = [];
  const now = new Date().toISOString();
  const actor = gate.admin?.email || gate.admin?.uid || "system";

  // Batch writes (Firestore cap 500 ops/batch; roster fits in one but chunk anyway).
  let batch = adminDb.batch();
  let batchOps = 0;

  for (const d of snap.docs) {
    const t = { id: d.id, ...d.data() };
    const already = !!t.account?.classification;
    if (already) { skipped += 1; continue; }

    const def = classifyDefault(t);
    const account = {
      classification: def.classification,
      complimentary: !!def.complimentary,
      classifiedBy: `seed:${actor}`,
      classifiedAt: now,
    };
    preview.push({ tenantId: t.id, businessName: t.businessName || null, ...account, protected: accountOf(t).protected });
    stamped += 1;

    if (!dry) {
      batch.set(d.ref, { account }, { merge: true });
      batchOps += 1;
      if (batchOps >= 450) { await batch.commit(); batch = adminDb.batch(); batchOps = 0; }
    }
  }
  if (!dry && batchOps > 0) await batch.commit();

  if (!dry) {
    await logAdminAction({ action: "account.seed_classifications", actor: gate.admin, target: { stamped, skipped }, details: { stamped, skipped }, req });
  }

  return Response.json({
    ok: true,
    dry,
    stamped,
    skipped,
    total: snap.size,
    preview: preview.slice(0, 200),
    note: dry ? "Dry run — nothing written." : "Only account.* fields were written.",
  });
}
