import { adminDb, adminAuth } from "@/lib/firebase-admin";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member" };
  } catch { return null; }
}

// DELETE /api/dashboard/forms/[id] — remove a booking form. Existing bookings
// already store their own formSlug/formName, so deleting a form never affects
// historical records; it only retires the live link.
export async function DELETE(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Insufficient permissions" }, { status: 403 });
  }

  await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookingForms").doc(params.id)
    .delete();

  return Response.json({ ok: true });
}
