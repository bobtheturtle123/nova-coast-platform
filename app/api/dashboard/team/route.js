import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { v4 as uuidv4 } from "uuid";
import { getEffectivePlan, getSeatLimit } from "@/lib/plans";
import { normalizeRole } from "@/lib/roles";
import { resolveQcScope } from "@/lib/qcScope";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member", memberId: decoded.memberId || null, uid: decoded.uid, email: decoded.email };
  } catch { return null; }
}

const ALL_SKILLS = [
  "classicDaytime", "luxuryDaytime", "drone", "realTwilight",
  "premiumCinematicVideo", "luxuryCinematicVideo", "socialReel",
  "matterport", "zillow3d",
];

// GET — list team members
export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const snap = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("team")
    .limit(200)
    .get();

  let members = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  // QC isolation: a restricted QC must never see other team members (so two QCs
  // can't discover each other). They only see their own record.
  const qc = await resolveQcScope(ctx);
  if (qc.restrict) {
    members = members.filter((m) => m.id === qc.memberId);
  }

  return Response.json({ members });
}

// POST — create team member
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const isPrivileged = ctx.role === "owner" || ctx.role === "admin";
  if (!isPrivileged) {
    return Response.json({ error: "Insufficient permissions to manage team" }, { status: 403 });
  }

  // Seat limit enforcement
  const tenantDoc = await adminDb.collection("tenants").doc(ctx.tenantId).get();
  const tenant    = tenantDoc.data() || {};
  const plan      = getEffectivePlan(tenant);
  const seatLimit = getSeatLimit(plan, tenant.addonSeats || 0); // null = unlimited (Scale)

  if (seatLimit !== null) {
    const existingSnap = await adminDb
      .collection("tenants").doc(ctx.tenantId)
      .collection("team").get();
    const currentCount = existingSnap.size + 1; // +1 for owner
    if (currentCount >= seatLimit) {
      return Response.json({
        error: `Seat limit reached. Your ${plan} plan includes ${seatLimit} seat${seatLimit !== 1 ? "s" : ""}. Upgrade your plan or add extra seats from the billing page.`,
        seatLimitReached: true,
      }, { status: 403 });
    }
  }

  const VALID_PERM_KEYS = ["canViewListings","canCreateBookings","canViewRevenue","canViewReports","canManageTeam","canManageProducts","canEditSettings"];

  const body  = await req.json();
  const id    = uuidv4().replace(/-/g, "").slice(0, 16);
  const calendarToken = uuidv4().replace(/-/g, "");
  const role  = normalizeRole(body.role);
  const member = {
    id,
    name:          (body.name || "").slice(0, 80),
    email:         (body.email || "").toLowerCase(),
    phone:         body.phone || "",
    homeZip:       (body.homeZip || "").slice(0, 10),
    role,
    customRoleTitle: (body.customRoleTitle || "").slice(0, 40),
    skills:        Array.isArray(body.skills) ? body.skills.map(String).slice(0, 50) : [],
    color:         body.color || "#3486cf",
    active:        body.active !== false,
    payRate:       body.payRate != null ? Number(body.payRate) || 0 : 0,
    serviceRates:  body.serviceRates && typeof body.serviceRates === "object" ? body.serviceRates : {},
    bufferMinutes: body.bufferMinutes != null ? Number(body.bufferMinutes) || 0 : 0,
    workingHours:  body.workingHours && typeof body.workingHours === "object" ? body.workingHours : {},
    permissions:   body.permissions && typeof body.permissions === "object"
      ? Object.fromEntries(VALID_PERM_KEYS.map((k) => [k, !!body.permissions[k]]))
      : Object.fromEntries(VALID_PERM_KEYS.map((k) => [k, false])),
    showInScheduling: body.showInScheduling !== undefined ? !!body.showInScheduling : role === "photographer",
    photoUrl:      typeof body.photoUrl === "string" ? body.photoUrl.slice(0, 500) : "",
    notifyOnNewBooking: !!body.notifyOnNewBooking,
    // QC (Quality Control) reviewer flag — drives booking assignment + isolation.
    isQc:          !!body.isQc,
    calendarToken,
    tenantId:      ctx.tenantId,
  };

  const batch = adminDb.batch();
  batch.set(
    adminDb.collection("tenants").doc(ctx.tenantId).collection("team").doc(id),
    member
  );
  // Top-level lookup so the iCal endpoint can find tenantId without collectionGroup query
  batch.set(
    adminDb.collection("calendarTokens").doc(calendarToken),
    { tenantId: ctx.tenantId, memberId: id }
  );
  await batch.commit();

  return Response.json({ member });
}
