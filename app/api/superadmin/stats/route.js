import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { aggregateMrr } from "@/lib/platformEconomics";

export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.FINANCE_VIEW);
  if (!gate.ok) return gate.response;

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
