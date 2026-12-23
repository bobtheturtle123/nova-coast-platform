import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolveQcScope } from "@/lib/qcScope";
import { findDuplicateClusters } from "@/lib/customerDedupe";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "owner", memberId: decoded.memberId || null, uid: decoded.uid, email: decoded.email };
  } catch { return null; }
}

// GET /api/dashboard/agents/duplicates
// Flags potential duplicate customer records WITHIN the caller's own tenant.
// Read-only — nothing is merged. Matching is on normalized email / phone / name;
// each cluster reports the signals that linked it so an admin can judge.
export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  // QC isolation: restricted QCs never see the customer list, so no dedupe view.
  const qc = await resolveQcScope(ctx);
  if (qc.restrict) return Response.json({ clusters: [] });

  const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);
  const [snap, tenantSnap] = await Promise.all([
    tenantRef.collection("agents").limit(2000).get(),
    tenantRef.get(),
  ]);
  const ownerEmail = (tenantSnap.data()?.email || "").toLowerCase().trim();

  const records = snap.docs
    .map((d) => {
      const x = d.data() || {};
      return { id: d.id, email: x.email || "", name: x.name || "", phone: x.phone || "", company: x.company || "", hasAccount: x.hasAccount === true };
    })
    .filter((r) => !ownerEmail || (r.email || "").toLowerCase().trim() !== ownerEmail);

  const clusters = findDuplicateClusters(records);
  return Response.json({ clusters, total: clusters.length });
}
