import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { accountOf, isPayingTenant } from "@/lib/accountClassification";
import { monthlyStorageCostUsd } from "@/lib/storage";
import { PLANS } from "@/lib/tenants";
import { classifyTenant, archiveTenant, suspendTenant, restoreTenant } from "@/lib/tenantLifecycle";

// GET /api/superadmin/accounts/[tenantId] — detail view (read-only).
export async function GET(req, { params }) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const tenantId = params.tenantId;
  const ref = adminDb.collection("tenants").doc(tenantId);
  const snap = await ref.get();
  if (!snap.exists) return Response.json({ error: "Tenant not found" }, { status: 404 });

  const t = { id: snap.id, ...snap.data() };
  const acct = accountOf(t);
  const storageBytes = Math.max(0, t.storage?.totalBytes || 0);
  const planKey = t.permanentPlan || t.subscriptionPlan || "solo";
  const plan = PLANS[planKey] || null;

  let userCount = null, bookingsCount = null, galleriesCount = null;
  try { userCount = (await ref.collection("team").count().get()).data().count; } catch {}
  try { bookingsCount = (await ref.collection("bookings").count().get()).data().count; } catch {}
  try { galleriesCount = (await ref.collection("galleries").count().get()).data().count; } catch {}

  return Response.json({
    account: {
      id: t.id,
      businessName: t.businessName || null,
      email: t.email || null,
      ownerName: t.ownerName || null,
      ownerUid: t.ownerUid || null,
      slug: t.slug || null,
      createdAt: t.createdAt?.toDate?.()?.toISOString?.() ?? null,
      subscriptionStatus: t.subscriptionStatus || null,
      subscriptionPlan: planKey,
      permanentPlan: t.permanentPlan || null,
      classification: acct.classification,
      state: acct.state,
      protected: acct.protected,
      complimentary: acct.complimentary,
      paying: isPayingTenant(t),
      archivedAt: acct.archivedAt,
      suspendedAt: acct.suspendedAt,
      classifiedBy: acct.classifiedBy,
      classifiedAt: acct.classifiedAt,
      storage: {
        totalBytes: storageBytes,
        photoBytes: t.storage?.photoBytes || 0,
        videoBytes: t.storage?.videoBytes || 0,
        documentBytes: t.storage?.documentBytes || 0,
        floorPlanBytes: t.storage?.floorPlanBytes || 0,
        monthlyUsd: Math.round(monthlyStorageCostUsd(storageBytes) * 100) / 100,
      },
      counts: { users: userCount, bookings: bookingsCount, galleries: galleriesCount },
      estRevenueUsd: isPayingTenant(t) && plan ? plan.price : 0,
    },
  });
}

// PATCH /api/superadmin/accounts/[tenantId] — classify / archive / suspend / restore.
// All reversible. Never deletes. Protected accounts refuse state changes.
export async function PATCH(req, { params }) {
  const gate = await requireAdmin(req, CAPS.TENANTS_EDIT);
  if (!gate.ok) return gate.response;

  const tenantId = params.tenantId;
  const body = await req.json().catch(() => ({}));
  const { action } = body;

  let out;
  switch (action) {
    case "classify":
      out = await classifyTenant(tenantId, { classification: body.classification, complimentary: body.complimentary }, gate.admin, req);
      break;
    case "archive":
      out = await archiveTenant(tenantId, gate.admin, req);
      break;
    case "suspend":
      out = await suspendTenant(tenantId, gate.admin, req);
      break;
    case "restore":
      out = await restoreTenant(tenantId, gate.admin, req);
      break;
    default:
      return Response.json({ error: "Unknown action. Use classify|archive|suspend|restore." }, { status: 400 });
  }

  if (!out?.ok) return Response.json({ error: out?.error || "Action failed" }, { status: 400 });
  return Response.json(out);
}
