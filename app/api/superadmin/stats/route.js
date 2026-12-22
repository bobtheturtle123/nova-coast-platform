import { adminDb } from "@/lib/firebase-admin";
import { isSuperAdminVerified } from "@/lib/superadmin";
import { aggregateMrr } from "@/lib/platformEconomics";

export async function GET(req) {
  if (!await isSuperAdminVerified(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const tenantsSnap = await adminDb.collection("tenants").limit(2000).get();
  const tenants = tenantsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const activeTenants = tenants.filter((t) =>
    t.subscriptionStatus === "active" || t.subscriptionStatus === "trialing"
  ).length;

  // MRR from the REAL plan prices (lib/plans.js), respecting permanentPlan
  // overrides and fee-exempt/unlimited accounts. Replaces the old hardcoded
  // PLAN_PRICES map whose ids (starter/pro/agency) never matched real plans.
  const { mrr } = aggregateMrr(tenants);

  let totalBookings = 0;
  try {
    const c = await adminDb.collectionGroup("bookings").count().get();
    totalBookings = c.data().count;
  } catch { totalBookings = null; }

  // Return aggregate stats only — never return raw tenant objects
  return Response.json({
    totalTenants:  tenants.length,
    activeTenants,
    mrr,
    totalBookings,
  });
}
