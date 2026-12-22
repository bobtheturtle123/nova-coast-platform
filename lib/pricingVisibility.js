// ─────────────────────────────────────────────────────────────────────────────
// PRICING VISIBILITY  (server-side, per-recipient)
// ─────────────────────────────────────────────────────────────────────────────
//
// Decides whether a SPECIFIC recipient email is authorized to see financial
// information (totals, service prices, deposits, balances, discounts, taxes,
// fees, payment status, receipts, payment links) in a notification.
//
// This reuses the existing team role/permission model (lib/roles.js). It does
// NOT invent a new auth system:
//   • Owner / Admin             → always allowed (full dashboard access).
//   • Any other team member     → allowed only if their role/permissions grant
//                                 canViewRevenue (the existing "view revenue"
//                                 permission that gates all financial UI).
//   • Unknown email (not a team member on this tenant) → DENIED (secure default).
//
// Clients are the payers and are never gated here — their own receipts/invoices
// always show their own financials. This module is only consulted for INTERNAL
// recipients (photographers, admins, team members) at send time.

import { normalizeRole } from "@/lib/roles";

// Pure predicate: does this team-member record grant pricing visibility?
// Exported so it can be unit-tested without Firestore.
export function memberCanViewPricing(member) {
  if (!member) return false;
  const role = normalizeRole(member.role);
  if (role === "owner" || role === "admin") return true;
  return member?.permissions?.canViewRevenue === true;
}

// Normalize an email for comparison.
function norm(e) {
  return String(e || "").toLowerCase().trim();
}

// Is this email one of the tenant's owner/billing addresses?
export function isOwnerEmail(tenant, email) {
  const e = norm(email);
  if (!e) return false;
  const owners = [tenant?.ownerEmail, tenant?.email, tenant?.branding?.email]
    .map(norm)
    .filter(Boolean);
  return owners.includes(e);
}

// Resolve pricing visibility for a recipient at send time. Async: it reads the
// tenant's team subcollection. Best-effort and defensive — ANY uncertainty
// (missing tenant id, lookup error, unknown email) resolves to `false` so we
// never leak financials to someone we could not positively authorize.
export async function canViewPricing(tenant, email) {
  try {
    const e = norm(email);
    if (!e) return false;
    if (isOwnerEmail(tenant, e)) return true;

    const tenantId = tenant?.id || tenant?.tenantId;
    if (!tenantId) return false; // cannot verify → deny

    const { adminDb } = await import("@/lib/firebase-admin");
    const snap = await adminDb
      .collection("tenants").doc(tenantId)
      .collection("team").where("email", "==", e).limit(1).get();
    if (snap.empty) {
      // Try a case-tolerant scan (emails are sometimes stored un-normalized).
      const all = await adminDb
        .collection("tenants").doc(tenantId)
        .collection("team").limit(200).get();
      const match = all.docs.map((d) => d.data()).find((m) => norm(m.email) === e);
      return match ? memberCanViewPricing(match) : false;
    }
    return memberCanViewPricing(snap.docs[0].data());
  } catch (err) {
    console.warn("[pricingVisibility] canViewPricing failed, denying:", err?.message || err);
    return false;
  }
}
