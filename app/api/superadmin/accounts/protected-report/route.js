import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { accountOf, isProtected, CLASSIFICATION_LABELS } from "@/lib/accountClassification";
import {
  isFeeExemptTenantId, isSuperAdminEmail, isUnlimitedTenant,
  getEffectivePlan, PLANS,
} from "@/lib/plans";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/superadmin/accounts/protected-report
//
// READ-ONLY investigation tool for Part 7. Returns, for every protected tenant,
// WHY it is protected and its RAW billing fields side-by-side so the Nova Coast
// "Scale + complimentary + trialing simultaneously" conflict is visible without
// touching Stripe. Writes NOTHING. Any protection change or display fix is a
// separate, explicitly-approved follow-up — this endpoint only surfaces truth.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const snap = await adminDb.collection("tenants").limit(1000).get();
  const rows = [];

  for (const d of snap.docs) {
    const t = { id: d.id, ...d.data() };
    if (!isProtected(t)) continue;

    const acct = accountOf(t);

    // Why is it protected? (immutable signals, most-specific first)
    const reasons = [];
    if (isFeeExemptTenantId(t.id)) {
      reasons.push("fee-exempt tenant id (BUILTIN_FEE_EXEMPT_TENANT_IDS or PLATFORM_FEE_EXEMPT_TENANT_IDS)");
    }
    const ownerEmail = t.email || t.ownerEmail || null;
    if (ownerEmail && isSuperAdminEmail(ownerEmail)) {
      reasons.push(`superadmin-owned tenant (owner email is on the superadmin allowlist)`);
    }
    if (t.account?.protected) {
      reasons.push("manually flagged account.protected = true");
    }
    if (!reasons.length) reasons.push("isProtected() true (unclassified signal)");

    const effectivePlanId = getEffectivePlan(t);
    const effectivePlan = PLANS[effectivePlanId] || null;

    rows.push({
      tenantId: t.id,
      businessName: t.businessName || t.name || null,
      email: ownerEmail,
      whyProtected: reasons,
      classification: acct.classification,
      classificationLabel: CLASSIFICATION_LABELS[acct.classification] || acct.classification,
      complimentary: acct.complimentary,
      isUnlimited: isUnlimitedTenant(t),
      state: acct.state,

      // RAW billing fields — exactly as stored, no reconciliation. This is the
      // point of the report: show every field that feeds the plan display so the
      // conflict is obvious.
      billing: {
        subscriptionPlan: t.subscriptionPlan ?? null,
        permanentPlan: t.permanentPlan ?? null,
        subscriptionStatus: t.subscriptionStatus ?? null,
        unlimitedFlag: t.unlimited ?? null,
        storedComplimentary: t.account?.complimentary ?? null,
        stripeCustomerId: t.stripeCustomerId ? "present" : null, // never the value
        stripeSubscriptionId: t.stripeSubscriptionId ? "present" : null,
        effectivePlanId,
        effectivePlanName: effectivePlan?.name ?? null,
      },

      // A plain-language reconciliation note (display-only guidance; applies NO fix).
      note: buildConflictNote(t, effectivePlanId),
    });
  }

  // Protected tenants first by name for a stable report.
  rows.sort((a, b) => String(a.businessName || "").localeCompare(String(b.businessName || "")));

  return Response.json({
    generatedAt: new Date().toISOString(),
    count: rows.length,
    summary:
      "Read-only. Lists every protected tenant and why it is protected. Protected = immutable " +
      "signals only (fee-exempt tenant id OR superadmin-owner email); a stored flag can add " +
      "protection but never remove it. RAW billing fields are shown unreconciled so conflicts " +
      "(e.g. Scale + complimentary + trialing) are visible. This endpoint changes nothing in " +
      "Firestore or Stripe — any entitlement/display fix is a separate approved follow-up.",
    protectedTenants: rows,
  });
}

function buildConflictNote(t, effectivePlanId) {
  const bits = [];
  const unlimited = isUnlimitedTenant(t);
  if (unlimited && t.subscriptionStatus && t.subscriptionStatus !== "active") {
    bits.push(
      `Entitlement is complimentary lifetime "${PLANS.unlimited.name}" (fee-exempt) via immutable ` +
      `ownership — the Stripe subscriptionStatus "${t.subscriptionStatus}" is irrelevant to this ` +
      `tenant's access and should NOT drive the plan badge.`
    );
  }
  if (unlimited && t.subscriptionPlan && t.subscriptionPlan !== "unlimited") {
    bits.push(
      `subscriptionPlan="${t.subscriptionPlan}" is stale/ignored for billing because getEffectivePlan() ` +
      `returns "${effectivePlanId}" (unlimited) for a fee-exempt tenant.`
    );
  }
  if (!bits.length) return "No plan-display conflict detected for this tenant.";
  return bits.join(" ");
}
