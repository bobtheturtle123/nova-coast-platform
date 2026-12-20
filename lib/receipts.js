// ─────────────────────────────────────────────────────────────────────────────
// BRANDED RECEIPT DISPATCH  (spec §11)
// ─────────────────────────────────────────────────────────────────────────────
//
// Sends a tenant-branded courtesy receipt AFTER a server-verified successful
// payment or refund, with strict de-duplication so a retried webhook, an
// out-of-order event, and the success-page verify fallback can never produce a
// second receipt for the same money movement.
//
// Dedup is a Firestore transaction on tenants/{tenantId}/receiptLog/{dedupKey}
// where dedupKey is derived from the Stripe charge/PI/refund id — the single
// source of truth shared by every code path that might send the same receipt.
//
// This NEVER disables Stripe's own mandatory notifications; it is an additional
// branded email. It does not move money, retrieve from Stripe, or mutate the
// booking — callers pass already-verified, server-authoritative amounts in cents.

import { adminDb } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { sendPaymentReceipt } from "@/lib/email";
import { RECEIPT_KINDS } from "@/lib/receiptTemplate";
import { externalSideEffectsAllowed } from "@/lib/sandboxGuard";

const DOLLARS_TO_CENTS = (v) => Math.round((Number(v) || 0) * 100);

// A short, human-friendly receipt reference derived from the booking + charge.
// Deterministic (same inputs → same number) so a resend shows the same ref.
export function receiptNumberFor(bookingRef, chargeOrPiId) {
  const a = String(bookingRef || "").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "0000";
  const b = String(chargeOrPiId || "").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "0000";
  return `${a}-${b}`;
}

/**
 * Map a booking + a verified payment into the receipt shape buildReceiptHtml
 * expects. All money is server-authoritative: amountPaidCents comes from the
 * Stripe object; order total / discount come from the booking's stored pricing.
 */
export function buildReceiptFromBooking({
  booking,
  kind,
  amountPaidCents,
  paymentMethodBrand = "card",
  paymentMethodLast4 = "",
  paymentDateISO = null,
  receiptNumber = "",
  pdfUrl = "",
}) {
  const b = booking || {};
  const orderTotalCents = DOLLARS_TO_CENTS(b.totalPrice);
  const discountCents = DOLLARS_TO_CENTS(b.promoDiscount);
  // Subtotal before the promo discount so (subtotal − discount) === order total.
  const subtotalCents = orderTotalCents + discountCents;

  // Outstanding AFTER this transaction.
  let outstandingCents = 0;
  if (kind === RECEIPT_KINDS.DEPOSIT) {
    const remaining = b.remainingBalance != null
      ? DOLLARS_TO_CENTS(b.remainingBalance)
      : Math.max(0, orderTotalCents - amountPaidCents);
    outstandingCents = Math.max(0, remaining);
  } else {
    outstandingCents = 0; // balance / full / refund settle the balance
  }

  // Optional line items — only when the booking carries readable names. The
  // template renders amounts only when present, so a names-only list is fine.
  const lineItems = [];
  const pushNames = (val) => {
    if (Array.isArray(val)) val.forEach((n) => n && lineItems.push({ label: String(n) }));
    else if (typeof val === "string" && val.trim()) lineItems.push({ label: val.trim() });
  };
  if (b.packageName) pushNames(b.packageName);
  pushNames(b.serviceNames || b.services);
  pushNames(b.addonNames || b.addons);

  return {
    kind,
    receiptNumber,
    bookingReference: b.id || b.bookingId || "",
    customerName: b.clientName || "",
    propertyAddress: b.fullAddress || b.address || "",
    lineItems,
    subtotalCents,
    discountCents,
    taxCents: DOLLARS_TO_CENTS(b.taxAmount),
    // Processing fee is a platform↔tenant matter, not something the customer
    // paid on top — omit it from the customer receipt so amounts reconcile.
    feeCents: 0,
    orderTotalCents,
    amountPaidCents,
    outstandingCents,
    paymentDateISO: paymentDateISO || new Date().toISOString(),
    paymentMethodBrand,
    paymentMethodLast4,
    promoCode: b.promoCode || "",
    pdfUrl,
    to: b.clientEmail || null,
  };
}

/**
 * De-duplicated send. Returns { sent: bool, skipped?: "duplicate"|"no-recipient" }.
 * The transaction claims the dedupKey atomically BEFORE sending, so concurrent
 * webhook + verify-fallback callers can never both send.
 */
export async function sendReceiptOnce({
  tenantId,
  tenant = null,
  booking,
  kind,
  amountPaidCents,
  dedupKey,
  paymentMethodBrand,
  paymentMethodLast4,
  paymentDateISO,
  chargeOrPiId,
  resend = false,
}) {
  if (!tenantId || !booking || !dedupKey) return { sent: false, skipped: "bad-args" };
  if (!amountPaidCents || amountPaidCents <= 0) return { sent: false, skipped: "zero-amount" };

  const logRef = adminDb.collection("tenants").doc(tenantId)
    .collection("receiptLog").doc(dedupKey);

  // Claim atomically unless this is an explicit authorized resend.
  if (!resend) {
    const claimed = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(logRef);
      if (snap.exists) return false;
      tx.set(logRef, {
        kind, amountPaidCents, chargeOrPiId: chargeOrPiId || null,
        sentAt: new Date(), bookingId: booking.id || booking.bookingId || null,
      });
      return true;
    });
    if (!claimed) return { sent: false, skipped: "duplicate" };
  }

  const resolvedTenant = tenant || (await getTenantById(tenantId));
  if (!resolvedTenant) return { sent: false, skipped: "no-tenant" };

  const receipt = buildReceiptFromBooking({
    booking, kind, amountPaidCents,
    paymentMethodBrand, paymentMethodLast4, paymentDateISO,
    receiptNumber: receiptNumberFor(booking.id || booking.bookingId, chargeOrPiId),
  });
  if (!receipt.to) return { sent: false, skipped: "no-recipient" };

  // Sandbox safety: during preview/sandbox testing do not email a real customer.
  // Roll back the dedup claim so a genuine (non-sandbox) run can still send later.
  if (!externalSideEffectsAllowed()) {
    if (!resend) await logRef.delete().catch(() => {});
    return { sent: false, skipped: "sandbox-suppressed" };
  }

  try {
    await sendPaymentReceipt({ tenant: resolvedTenant, booking, receipt });
    if (resend) {
      await logRef.set({
        kind, amountPaidCents, chargeOrPiId: chargeOrPiId || null,
        resentAt: new Date(), bookingId: booking.id || booking.bookingId || null,
      }, { merge: true });
    }
    return { sent: true };
  } catch (e) {
    // Roll back the claim so a later retry can succeed (never leave a phantom
    // "sent" marker that permanently suppresses the receipt).
    if (!resend) await logRef.delete().catch(() => {});
    return { sent: false, skipped: "send-failed", error: e?.message || String(e) };
  }
}

// Map a booking payment "type" to a receipt kind.
export function receiptKindForType(type) {
  if (type === "deposit") return RECEIPT_KINDS.DEPOSIT;
  if (type === "balance") return RECEIPT_KINDS.BALANCE;
  if (type === "full") return RECEIPT_KINDS.FULL;
  if (type === "refund") return RECEIPT_KINDS.REFUND;
  return RECEIPT_KINDS.FULL;
}
