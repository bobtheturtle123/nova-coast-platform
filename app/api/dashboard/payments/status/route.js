import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { stripe } from "@/lib/stripe";
import { assessConnectAccount, assessDirectEligibility } from "@/lib/connect";
import { normalizePaymentMigration, PAYMENT_ARCHITECTURE, resolveNewPaymentContext } from "@/lib/paymentArchitecture";

export const dynamic = "force-dynamic";

// ─────────────────────────────────────────────────────────────────────────────
// SETTINGS → PAYMENTS STATUS  (spec §7/§10)
// ─────────────────────────────────────────────────────────────────────────────
// Read-only status for the tenant's CURRENT client-payment account. Surfaces
// connection, business name, payments/payouts, verification, descriptor,
// branding and Dashboard access so the Payments settings page can render without
// exposing raw Stripe internals or secret keys. Owner/admin may view; this route
// performs NO writes and NO live Stripe changes (only an account retrieval).

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    const role = decoded.role || (decoded.memberId ? "member" : "owner");
    return { tenantId: decoded.tenantId, role };
  } catch { return null; }
}

// Shape a retrieved account into a customer/owner-safe view (no secrets).
function accountView(account) {
  if (!account) return null;
  const base = assessConnectAccount(account);
  const elig = assessDirectEligibility(account);
  return {
    businessName: account.business_profile?.name || account.settings?.dashboard?.display_name || null,
    statementDescriptor: account.settings?.payments?.statement_descriptor || null,
    paymentsEnabled: account.charges_enabled === true,
    payoutsEnabled: account.payouts_enabled === true,
    cardPayments: account.capabilities?.card_payments || null,
    requirementsDue: (account.requirements?.currently_due || []).length,
    disabledReason: account.requirements?.disabled_reason || null,
    dashboardType: elig.dashboardType,
    stripeAssumesLosses: elig.stripeAssumesLosses,
    status: base.status,
    ready: base.ok,
  };
}

export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Only an owner or admin can view payment settings." }, { status: 403 });
  }

  const tenant = (await adminDb.collection("tenants").doc(ctx.tenantId).get()).data() || {};
  const migration = normalizePaymentMigration(tenant.paymentMigration);
  const newCtx = resolveNewPaymentContext(tenant); // which architecture NEW bookings use now

  const legacyAccountId = tenant.stripeConnectAccountId || null;
  const directAccountId = migration.directAccountId || null;

  // The account NEW bookings would currently charge on.
  const activeArchitecture = newCtx.architecture;
  const activeAccountId = activeArchitecture === PAYMENT_ARCHITECTURE.DIRECT ? directAccountId : legacyAccountId;

  async function view(id) {
    if (!id) return null;
    try { return accountView(await stripe.accounts.retrieve(id)); }
    catch { return { status: "temporarily_unavailable", ready: false, error: true }; }
  }

  const [active, direct] = await Promise.all([
    view(activeAccountId),
    directAccountId && directAccountId !== activeAccountId ? view(directAccountId) : Promise.resolve(null),
  ]);

  return Response.json({
    connected: !!activeAccountId,
    activeArchitecture,
    activeAccountId,
    legacyAccountId,
    directAccountId,
    tenantBusinessName: tenant.branding?.businessName || tenant.businessName || null,
    migration: {
      state: migration.state,
      directAccountVerified: migration.directAccountVerified,
      enabledAt: migration.enabledAt,
    },
    account: active,
    directAccount: direct,
  });
}
