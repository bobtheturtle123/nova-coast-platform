// ─────────────────────────────────────────────────────────────────────────────
// BRANDED PAYMENT RECEIPTS  (pure HTML/subject builders — no I/O, unit-tested)
// ─────────────────────────────────────────────────────────────────────────────
//
// Spec §11: tenant-branded receipts sent via our existing email infrastructure
// (NOT a replacement for Stripe's own mandatory notifications). These builders
// are pure so they can be unit-tested without sending mail; lib/email.js wraps
// buildReceiptHtml in the shared emailWrapper and sends via Resend.
//
// A receipt is only ever generated for a SERVER-VERIFIED successful payment
// (the caller passes the verified amount/charge) — never speculatively.

export const RECEIPT_KINDS = Object.freeze({
  DEPOSIT: "deposit",
  BALANCE: "balance",
  FULL:    "full",
  REFUND:  "refund",
});

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Money is stored in cents on the Stripe objects but dollars on the booking in
// this codebase. These builders take EXPLICIT cents to avoid ambiguity and the
// caller converts once. Always server-authoritative.
export function formatMoneyCents(cents) {
  const n = Math.round(Number(cents) || 0) / 100;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function receiptHeading(kind) {
  switch (kind) {
    case RECEIPT_KINDS.REFUND:  return "Refund Issued";
    case RECEIPT_KINDS.DEPOSIT: return "Payment Received";
    case RECEIPT_KINDS.BALANCE: return "Payment Received";
    case RECEIPT_KINDS.FULL:    return "Payment Received";
    default:                    return "Payment Received";
  }
}

/**
 * Subject line — spec §11: "Your {Business Name} Receipt #{Receipt Number}".
 * Refunds get a distinct subject so customers aren't confused by a "receipt".
 */
export function buildReceiptSubject({ businessName, receiptNumber, kind } = {}) {
  const biz = (businessName || "").trim();
  // "Your Acme Media Receipt" when branded; a clean "Your Receipt" otherwise
  // (never the doubled "Your Your Receipt").
  const prefix = biz ? `Your ${biz}` : "Your";
  const num = receiptNumber ? ` #${receiptNumber}` : "";
  if (kind === RECEIPT_KINDS.REFUND) {
    return `${prefix} Refund Confirmation${num}`;
  }
  return `${prefix} Receipt${num}`;
}

function row(label, value, { strong = false, color = null } = {}) {
  if (value == null || value === "") return "";
  const style = `padding:7px 0;border-bottom:1px solid #f0f0f0;${strong ? "font-weight:700;" : ""}${color ? `color:${color};` : ""}`;
  return `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#6b7280;font-size:13px">${esc(label)}</td><td style="${style};text-align:right">${esc(value)}</td></tr>`;
}

/**
 * Build the inner receipt HTML body (to be placed inside emailWrapper).
 *
 * @param {object} r
 *   kind              - one of RECEIPT_KINDS
 *   businessName      - tenant verified business name (dynamic; never hardcoded)
 *   receiptNumber     - human receipt reference
 *   bookingReference  - internal booking id/reference
 *   customerName
 *   propertyAddress   - full address incl. unit
 *   lineItems         - [{ label, amountCents }] services/packages/addons
 *   subtotalCents, discountCents, taxCents, feeCents, orderTotalCents
 *   amountPaidCents   - amount paid in THIS transaction
 *   outstandingCents  - balance still owed after this transaction
 *   paymentDateISO
 *   paymentMethodBrand, paymentMethodLast4
 *   pdfUrl            - optional downloadable branded PDF link
 *   supportEmail, supportPhone
 *   primaryColor, accentColor
 *   promoCode
 */
export function buildReceiptHtml(r = {}) {
  const {
    kind = RECEIPT_KINDS.FULL,
    businessName = "",
    receiptNumber = "",
    bookingReference = "",
    customerName = "",
    propertyAddress = "",
    lineItems = [],
    subtotalCents = null,
    discountCents = 0,
    taxCents = 0,
    feeCents = 0,
    orderTotalCents = null,
    amountPaidCents = 0,
    outstandingCents = 0,
    paymentDateISO = null,
    paymentMethodBrand = "",
    paymentMethodLast4 = "",
    pdfUrl = "",
    supportEmail = "",
    supportPhone = "",
    primaryColor = "#3486cf",
    promoCode = "",
  } = r;

  const isRefund = kind === RECEIPT_KINDS.REFUND;
  const heading = receiptHeading(kind);
  const dateStr = paymentDateISO
    ? new Date(paymentDateISO).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
    : new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  const method = [paymentMethodBrand, paymentMethodLast4 ? `•••• ${paymentMethodLast4}` : ""]
    .filter(Boolean).join(" ");

  const itemRows = (Array.isArray(lineItems) ? lineItems : [])
    .filter((it) => it && (it.label != null))
    .map((it) => `<tr><td style="padding:6px 0;color:#374151;font-size:14px">${esc(it.label)}</td><td style="padding:6px 0;text-align:right;color:#374151;font-size:14px">${it.amountCents != null ? formatMoneyCents(it.amountCents) : ""}</td></tr>`)
    .join("");

  const totalsRows = [
    subtotalCents != null ? row("Subtotal", formatMoneyCents(subtotalCents)) : "",
    discountCents ? row(promoCode ? `Discount (${promoCode})` : "Discount", `−${formatMoneyCents(discountCents)}`, { color: "#16a34a" }) : "",
    taxCents ? row("Tax", formatMoneyCents(taxCents)) : "",
    feeCents ? row("Processing", formatMoneyCents(feeCents)) : "",
    orderTotalCents != null ? row("Order total", formatMoneyCents(orderTotalCents), { strong: true }) : "",
  ].filter(Boolean).join("");

  const paidLabel = isRefund ? "Amount refunded" : "Amount paid";
  const paidColor = isRefund ? "#dc2626" : primaryColor;

  return `
    <h2 style="font-family:Georgia,serif;color:${primaryColor};font-size:24px;margin:0 0 4px">${esc(heading)}</h2>
    ${receiptNumber ? `<p style="color:#6b7280;font-size:13px;margin:0 0 20px">Receipt #${esc(receiptNumber)}</p>` : `<div style="margin:0 0 20px"></div>`}
    <p style="color:#374151;font-size:15px;margin:0 0 20px">
      Hi ${esc(customerName || "there")}, ${isRefund ? "a refund has been issued for" : "thank you for your payment to"} <strong>${esc(businessName || "us")}</strong>.
    </p>

    <table style="width:100%;border-collapse:collapse;margin:0 0 18px">
      ${row("Property", propertyAddress)}
      ${row("Booking reference", bookingReference)}
      ${row("Payment date", dateStr)}
      ${method ? row("Payment method", method) : ""}
    </table>

    ${itemRows ? `
    <table style="width:100%;border-collapse:collapse;margin:0 0 6px">
      <tr><td colspan="2" style="padding:0 0 6px;color:#6b7280;font-size:12px;text-transform:uppercase;letter-spacing:.04em">Services</td></tr>
      ${itemRows}
    </table>` : ""}

    <table style="width:100%;border-collapse:collapse;margin:0 0 18px">
      ${totalsRows}
    </table>

    <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;margin:0 0 20px">
      <table style="width:100%;border-collapse:collapse">
        <tr>
          <td style="color:#111827;font-size:15px;font-weight:700">${esc(paidLabel)}</td>
          <td style="text-align:right;color:${paidColor};font-size:18px;font-weight:700">${formatMoneyCents(amountPaidCents)}</td>
        </tr>
        ${!isRefund && outstandingCents > 0 ? `<tr>
          <td style="color:#6b7280;font-size:13px;padding-top:6px">Outstanding balance</td>
          <td style="text-align:right;color:#d97706;font-size:14px;font-weight:600;padding-top:6px">${formatMoneyCents(outstandingCents)}</td>
        </tr>` : ""}
        ${!isRefund && outstandingCents <= 0 ? `<tr>
          <td colspan="2" style="color:#16a34a;font-size:13px;font-weight:600;padding-top:6px">✓ Paid in full</td>
        </tr>` : ""}
      </table>
    </div>

    ${pdfUrl ? `<p style="margin:0 0 20px"><a href="${esc(pdfUrl)}" style="display:inline-block;background:#fff;border:1px solid ${primaryColor};color:${primaryColor};font-size:14px;font-weight:600;padding:10px 22px;border-radius:6px;text-decoration:none">Download PDF receipt →</a></p>` : ""}

    <p style="color:#6b7280;font-size:13px;margin:0;line-height:1.6">
      Questions about this ${isRefund ? "refund" : "receipt"}? Contact ${esc(businessName || "us")}${supportEmail ? ` at <a href="mailto:${esc(supportEmail)}" style="color:${primaryColor}">${esc(supportEmail)}</a>` : ""}${supportPhone ? ` or ${esc(supportPhone)}` : ""}.
    </p>
  `;
}
