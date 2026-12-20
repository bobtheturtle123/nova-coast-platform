import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { stripe, createDirectConnectAccount, createDirectOnboardingLink } from "@/lib/stripe";
import { assessDirectEligibility, invalidateAccountCache } from "@/lib/connect";
import {
  MIGRATION_STATE,
  normalizePaymentMigration,
  directChargesGloballyEnabled,
} from "@/lib/paymentArchitecture";

export const dynamic = "force-dynamic";

// ─────────────────────────────────────────────────────────────────────────────
// TENANT PAYMENT-ARCHITECTURE MIGRATION  (spec §6)
// ─────────────────────────────────────────────────────────────────────────────
// Owner-only control plane for moving a tenant from LEGACY destination charges
// to DIRECT charges on a newly-connected, controller-configured account.
//
// Hard safety rules enforced here:
//   • OWNER role only (financial-liability change) — admins/members blocked.
//   • Enabling direct charges requires the GLOBAL kill-switch
//     (STRIPE_DIRECT_CHARGES_ENABLED) AND a verified direct account. In
//     production the env is unset, so "enable" refuses — nothing can route to
//     the new architecture until the owner turns the flag on.
//   • The legacy stripeConnectAccountId is NEVER cleared — legacy bookings keep
//     their original account/refunds forever (spec §5).
//   • Every transition is audited (who/when/why) on tenant.paymentMigration.
//   • Rollback returns the tenant to LEGACY for NEW bookings but preserves the
//     direct account reference (controlled, reversible).

async function requireOwner(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return { error: "Unauthorized", status: 401 };
  let decoded;
  try { decoded = await adminAuth.verifyIdToken(auth); } catch { return { error: "Unauthorized", status: 401 }; }
  if (!decoded.tenantId) return { error: "Unauthorized", status: 401 };
  const role = decoded.role || (decoded.memberId ? "member" : "owner");
  if (role !== "owner") {
    return { error: "Only the account owner can change payment settings", status: 403 };
  }
  return { tenantId: decoded.tenantId, uid: decoded.uid, email: decoded.email || null };
}

function stateView(tenant) {
  const m = normalizePaymentMigration(tenant?.paymentMigration);
  return {
    state: m.state,
    directAccountId: m.directAccountId,
    directAccountVerified: m.directAccountVerified,
    legacyAccountId: tenant?.stripeConnectAccountId || null,
    globallyEnabled: directChargesGloballyEnabled(),
    enabledAt: m.enabledAt,
    enabledBy: m.enabledBy,
    failedReason: m.failedReason,
    updatedAt: m.updatedAt,
  };
}

export async function GET(req) {
  const ctx = await requireOwner(req);
  if (ctx.error) return Response.json({ error: ctx.error }, { status: ctx.status });

  const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);
  const tenant = (await tenantRef.get()).data() || {};
  const view = stateView(tenant);

  // If a direct account exists, surface its live eligibility (for the UI).
  if (view.directAccountId) {
    try {
      const account = await stripe.accounts.retrieve(view.directAccountId);
      view.eligibility = assessDirectEligibility(account);
    } catch {
      view.eligibility = { ok: false, status: "temporarily_unavailable", reason: "Stripe could not be reached" };
    }
  }
  return Response.json(view);
}

export async function POST(req) {
  const ctx = await requireOwner(req);
  if (ctx.error) return Response.json({ error: ctx.error }, { status: ctx.status });

  let body = {};
  try { body = await req.json(); } catch {}
  const action = String(body.action || "");

  const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);
  const tenant = (await tenantRef.get()).data() || {};
  const m = normalizePaymentMigration(tenant.paymentMigration);
  const now = new Date();
  const audit = { enabledBy: ctx.email || ctx.uid, updatedAt: now };

  async function save(patch) {
    await tenantRef.set({ paymentMigration: { ...m, ...patch, ...audit } }, { merge: true });
    const fresh = (await tenantRef.get()).data() || {};
    return stateView(fresh);
  }

  switch (action) {
    // ── Begin: create a NEW controller-configured account for direct charges ──
    case "connect-direct": {
      // Reuse an existing direct account if one is already attached.
      let accountId = m.directAccountId;
      if (!accountId) {
        const businessName = tenant.branding?.businessName || tenant.businessName || undefined;
        const email = tenant.ownerEmail || tenant.email || ctx.email || undefined;
        let account;
        try {
          account = await createDirectConnectAccount({ email, businessName });
        } catch (e) {
          const view = await save({ state: MIGRATION_STATE.MIGRATION_FAILED, failedReason: e?.message || "account creation failed" });
          return Response.json({ ...view, error: "Could not create the connected account" }, { status: 502 });
        }
        accountId = account.id;
      }
      let url;
      try {
        url = await createDirectOnboardingLink(accountId);
      } catch (e) {
        const view = await save({ state: MIGRATION_STATE.ONBOARDING_REQUIRED, directAccountId: accountId, failedReason: e?.message || "onboarding link failed" });
        return Response.json({ ...view, error: "Could not create the onboarding link" }, { status: 502 });
      }
      const view = await save({ state: MIGRATION_STATE.ONBOARDING_REQUIRED, directAccountId: accountId, directAccountVerified: false, failedReason: null });
      return Response.json({ ...view, onboardingUrl: url });
    }

    // ── Re-check the direct account and advance to READY_FOR_TESTING if eligible ──
    case "refresh-eligibility": {
      if (!m.directAccountId) return Response.json({ error: "No direct account to check" }, { status: 400 });
      let account;
      try { account = await stripe.accounts.retrieve(m.directAccountId); }
      catch { return Response.json({ error: "Stripe could not be reached" }, { status: 502 }); }
      const eligibility = assessDirectEligibility(account);
      invalidateAccountCache(m.directAccountId);
      const patch = eligibility.ok
        ? { state: MIGRATION_STATE.READY_FOR_TESTING, directAccountVerified: true, failedReason: null }
        : { state: MIGRATION_STATE.ONBOARDING_REQUIRED, directAccountVerified: false };
      const view = await save(patch);
      return Response.json({ ...view, eligibility });
    }

    // ── Turn ON direct charges for NEW bookings (gated) ──
    case "enable": {
      if (!directChargesGloballyEnabled()) {
        return Response.json({ error: "Direct charges are globally disabled (STRIPE_DIRECT_CHARGES_ENABLED is off). Enable the global flag before activating a tenant." }, { status: 409 });
      }
      if (!m.directAccountId) return Response.json({ error: "Connect a direct account first" }, { status: 400 });
      // Re-verify live eligibility right before enabling — never trust stored flag alone.
      let account;
      try { account = await stripe.accounts.retrieve(m.directAccountId); }
      catch { return Response.json({ error: "Stripe could not be reached" }, { status: 502 }); }
      const eligibility = assessDirectEligibility(account);
      if (!eligibility.ok) {
        const view = await save({ state: MIGRATION_STATE.ONBOARDING_REQUIRED, directAccountVerified: false });
        // Distinguish an onboarding/capability gap from a controller-config gap so
        // the owner knows exactly what to fix. Controller config (losses/fees/
        // dashboard/requirement_collection) must match the direct-charges contract
        // BEFORE activation (spec §6) — we never enable on a mis-configured account.
        const controllerBad = eligibility.controllerConfigOk === false;
        const error = controllerBad
          ? `The connected account's controller configuration does not match the direct-charges requirements (${(eligibility.controllerMismatches || []).join("; ") || "controller mismatch"}). It cannot be activated.`
          : "The connected account is not ready to accept payments yet";
        return Response.json({ ...view, eligibility, error }, { status: 409 });
      }
      const view = await save({ state: MIGRATION_STATE.DIRECT_ENABLED, directAccountVerified: true, enabledAt: now, failedReason: null });
      return Response.json({ ...view, eligibility });
    }

    // ── Controlled rollback to LEGACY for NEW bookings (keeps direct acct ref) ──
    case "rollback": {
      const view = await save({ state: MIGRATION_STATE.LEGACY });
      return Response.json({ ...view, rolledBack: true });
    }

    default:
      return Response.json({ error: "Unknown action" }, { status: 400 });
  }
}
