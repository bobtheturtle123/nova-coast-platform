import { adminDb } from "@/lib/firebase-admin";

/**
 * QC (Quality Control) scoping helper.
 *
 * A team member can be flagged `isQc` (per-member checkbox on the team form).
 * The tenant chooses a `qcMode` in Booking Defaults:
 *   - "notify_all" (default): every QC is notified of every booking and sees
 *     everything their role permits. No isolation.
 *   - "assign": a QC must be assigned to each booking. A QC then sees ONLY the
 *     listings/bookings assigned to them (full isolation) — never other QCs'
 *     work, revenue, reports, or the rest of the team.
 *
 * Owner / admin always have full access regardless of the QC flag, so an owner
 * who is also a QC is never restricted.
 *
 * Returns: { isQc, restrict, memberId, qcMode, role }
 *   - isQc:     this member is flagged as a QC
 *   - restrict: enforce full isolation for this request (isQc && assign mode && not owner/admin)
 *   - memberId: the resolved team member doc id (used to match booking.qcId)
 */
export async function resolveQcScope(ctx) {
  const empty = { isQc: false, restrict: false, memberId: null, qcMode: "notify_all", role: ctx?.role || null };
  if (!ctx || !ctx.tenantId) return empty;

  // Owner: never restricted, by definition. Short-circuit WITHOUT the tenant-doc
  // (qcMode) read or the member lookup — restrict is always false for an owner,
  // and no current caller depends on isQc/qcMode for an owner:
  //   • /api/dashboard/me is fetched only for NON-owners (dashboard layout).
  //   • listings GET: canReadListings() returns true for any non-photographer,
  //     so an owner passes regardless of isQc.
  // This removes ~2 reads from every owner dashboard list/stats call.
  const role = ctx.role || null;
  if (role === "owner") {
    return { isQc: false, restrict: false, memberId: ctx.memberId || null, qcMode: "notify_all", role: "owner" };
  }

  let qcMode = "notify_all";
  try {
    const tDoc = await adminDb.collection("tenants").doc(ctx.tenantId).get();
    const mode = tDoc.exists ? tDoc.data()?.bookingConfig?.qcMode : null;
    if (mode === "assign") qcMode = "assign";
  } catch {
    // On any read error, fall back to no restriction (fail-open to owner view,
    // never fail-closed in a way that hides data from legitimate staff).
  }

  // Resolve the member doc to read isQc + get the canonical member id.
  const member = await findMember(ctx);
  const memberId = member?.id || ctx.memberId || null;
  const isQc = member?.isQc === true;

  // Owner/admin are full-access. If role isn't in claims, treat a member whose
  // role is owner/admin as full-access too.
  const memberRole = (member?.role || role || "").toLowerCase();
  const isOwnerAdmin = role === "owner" || memberRole === "owner" || memberRole === "admin";

  const restrict = isQc && qcMode === "assign" && !isOwnerAdmin;

  return { isQc, restrict, memberId, qcMode, role: memberRole || role };
}

async function findMember(ctx) {
  const teamRef = adminDb.collection("tenants").doc(ctx.tenantId).collection("team");
  if (ctx.memberId) {
    const doc = await teamRef.doc(ctx.memberId).get();
    if (doc.exists) return { id: doc.id, ...doc.data() };
  }
  if (ctx.uid) {
    const snap = await teamRef.where("uid", "==", ctx.uid).limit(1).get();
    if (!snap.empty) return { id: snap.docs[0].id, ...snap.docs[0].data() };
  }
  if (ctx.email) {
    const snap = await teamRef.where("email", "==", ctx.email.toLowerCase()).limit(1).get();
    if (!snap.empty) return { id: snap.docs[0].id, ...snap.docs[0].data() };
  }
  return null;
}
