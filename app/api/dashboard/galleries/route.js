import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolveQcScope } from "@/lib/qcScope";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "owner", memberId: decoded.memberId || null, uid: decoded.uid, email: decoded.email };
  } catch { return null; }
}

export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  // QC isolation: restricted QCs only see galleries for bookings assigned to
  // them. Resolve that set of booking IDs first.
  const qc = await resolveQcScope(ctx);
  let allowedBookingIds = null;
  if (qc.restrict) {
    const assigned = await adminDb
      .collection("tenants").doc(ctx.tenantId)
      .collection("bookings").where("qcId", "==", qc.memberId).limit(500).get();
    allowedBookingIds = new Set(assigned.docs.map((d) => d.id));
  }

  const snap = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("galleries")
    .orderBy("createdAt", "desc")
    .limit(200)
    .get();

  const galleries = snap.docs
    .filter((d) => !allowedBookingIds || allowedBookingIds.has(d.data().bookingId))
    .map((d) => ({
      id: d.id,
      ...d.data(),
      mediaCount: (d.data().media || []).length,
    }));

  return Response.json({ galleries });
}
