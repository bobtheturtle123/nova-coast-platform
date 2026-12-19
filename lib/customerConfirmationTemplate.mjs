// Pure renderer for the CUSTOMER-facing booking confirmation email (Part 7).
//
// Mirrors the redesigned confirmation page: concise, professionally branded from
// the photography business, no KyoriaOS branding in the body, and — critically —
// NO internal notes, admin dashboard links, access credentials, or internal
// system info. It shares the address/line-item/payment/appointment primitives
// with the business notification template so the numbers and wording can never
// drift between the page, the internal email, and this customer email.
//
// Pure ESM, no I/O: branding, catalog, form, and resolved links are all passed
// in by lib/email.js.

import {
  escHtml, fmtTime, fmtDate, fmtShortDate,
  buildAddress, resolveLineItems, resolvePayment, resolveAppointments,
} from "./bookingNotificationTemplate.mjs";

export function renderCustomerConfirmationEmail({
  booking, tenant, catalog = null, form = null,
  appUrl = "", viewBookingUrl = "", portalUrl = "", isSignedInPortal = false,
  calendarLinks = [], receiptUrl = "", prepGuide = null,
}) {
  const bizName = tenant?.branding?.businessName || tenant?.businessName || "";
  const primary = tenant?.branding?.primaryColor || "#2563eb";
  const logoUrl = tenant?.branding?.logoUrl || tenant?.branding?.logo || "";
  const contactEmail = tenant?.branding?.email || tenant?.ownerEmail || "";
  const contactPhone = tenant?.branding?.phone || tenant?.phone || "";
  const bc = catalog?.bookingConfig || tenant?.bookingConfig || {};
  const currency = catalog?.pricingConfig?.currencySymbol || "$";
  const money = (n) => {
    const v = Number(n) || 0, neg = v < 0, abs = Math.abs(v);
    return `${neg ? "–" : ""}${currency}${Number.isInteger(abs) ? abs.toLocaleString("en-US") : abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // ── Status model (payment ⟂ appointment, kept independent — Part 1) ─────────
  const pay = resolvePayment(booking);
  const durationMin = Number(bc?.availability?.defaultDuration) || 120;
  const appts = resolveAppointments(booking, durationMin);
  const isTwilightOnly = appts[0]?.isTwilightOnly;
  const approvalRequired = (form && form.requireScheduleApproval != null)
    ? !!form.requireScheduleApproval
    : !!bc?.requireScheduleApproval;
  const apptStatus = booking.status === "confirmed" ? "confirmed"
    : approvalRequired ? "pending"
    : "requested";

  const addr = buildAddress(booking);
  const items = resolveLineItems(booking, catalog);
  const firstName = String(booking.clientName || "").trim().split(/\s+/)[0] || "there";

  // ── Headline + status explanation (NEVER promise a confirmation window that
  //    isn't configured — Part 1) ───────────────────────────────────────────
  let heading, explain;
  if (apptStatus === "confirmed") {
    heading = `You're confirmed, ${firstName}!`;
    explain = pay.status === "paid_full"
      ? `Your booking${bizName ? ` with ${bizName}` : ""} is confirmed and paid in full. The details are below.`
      : `Your booking${bizName ? ` with ${bizName}` : ""} is confirmed. The details are below.`;
  } else {
    heading = `Thank you, ${firstName}!`;
    const got = pay.status === "paid_full" ? "your payment and requested appointment"
      : pay.status === "deposit" ? "your deposit and requested appointment"
      : "your booking request";
    explain = `We've received ${got}. We'll email you to confirm your requested time or suggest another opening.`;
  }

  // ── Style tokens ──────────────────────────────────────────────────────────
  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const INK = "#111827", SUB = "#6b7280", LINE = "#e5e7eb", GREEN = "#15803d", GREENBG = "#f0fdf4", AMBER = "#b45309";
  const sectionGap = `<div style="height:20px;line-height:20px">&nbsp;</div>`;
  const btn = (href, label, kind) => {
    const bg = kind === "primary" ? primary : "#ffffff";
    const col = kind === "primary" ? "#ffffff" : INK;
    const bd = kind === "primary" ? primary : LINE;
    return `<a href="${escHtml(href)}" style="display:inline-block;background:${bg};color:${col};border:1px solid ${bd};text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;margin:0 8px 8px 0">${escHtml(label)}</a>`;
  };

  // ── Appointment block (daytime + twilight shown separately; Add-to-Calendar
  //    only for CONFIRMED appointments — Part 2) ─────────────────────────────
  const apptHtml = appts.map((a) => {
    const timeStr = a.start
      ? `${fmtTime(a.start)}${a.end ? ` – ${fmtTime(a.end)}` : ""}${booking.timezone ? ` ${escHtml(booking.timezone)}` : ""}`
      : "Time to be confirmed";
    return `<div style="margin:0 0 10px">
      <div style="font-size:14px;font-weight:600;color:${INK}">${escHtml(a.label)}</div>
      <div style="font-size:14px;color:${INK};margin-top:2px">${escHtml(fmtDate(booking.shootDate || booking.preferredDate)) || "Date to be confirmed"}</div>
      <div style="font-size:14px;color:${SUB};margin-top:1px">${timeStr}</div>
    </div>`;
  }).join("");

  const calHtml = (apptStatus === "confirmed" && calendarLinks.length)
    ? `<div style="margin-top:6px">${calendarLinks.map((c) => btn(c.url, c.label || "Add to Calendar", "secondary")).join("")}</div>`
    : "";

  // ── Services (customer view: names only, no internal cost breakdown beyond
  //    the payment summary) ──────────────────────────────────────────────────
  let svcNames = [
    ...items.packages.map((p) => p.name),
    ...items.services.map((s) => s.name),
    ...items.addons.map((a) => a.name + (a.qty ? ` (${a.qty})` : "")),
    ...items.retainers.map((r) => r.name),
  ];
  // Fallback for callers that pass no catalog but carry denormalized names on the
  // booking record (e.g. the post-payment notification path).
  if (!svcNames.length) {
    svcNames = [
      booking.packageName,
      ...(Array.isArray(booking.serviceNames) ? booking.serviceNames : []),
      ...(Array.isArray(booking.addonNames) ? booking.addonNames : []),
    ].filter(Boolean);
  }
  const svcHtml = svcNames.length
    ? svcNames.map((n) => `<div style="font-size:14px;color:${INK};padding:3px 0">${escHtml(n)}</div>`).join("")
    : "";

  // ── Payment summary (customer view) ─────────────────────────────────────────
  const payRow = (label, value, color) =>
    `<tr><td style="padding:4px 0;font-size:14px;color:${SUB}">${escHtml(label)}</td>
      <td style="padding:4px 0;text-align:right;font-size:14px;color:${color || INK};white-space:nowrap">${escHtml(value)}</td></tr>`;
  const payRows = [payRow("Order total", money(pay.total))];
  if (pay.status === "paid_full") payRows.push(payRow("Paid in full", money(pay.paid), GREEN));
  else if (pay.status === "deposit") {
    payRows.push(payRow("Amount paid", money(pay.paid), GREEN));
    if (pay.outstanding > 0) payRows.push(payRow("Balance due later", money(pay.outstanding), AMBER));
  } else if (pay.status === "free") { /* no payment rows */ }
  else payRows.push(payRow("Amount due", money(pay.outstanding), AMBER));

  const paidBanner = (pay.status === "paid_full" || pay.status === "deposit")
    ? `<div style="background:${GREENBG};border:1px solid #bbf7d0;border-radius:8px;padding:10px 14px;margin:0 0 10px">
         <span style="font-size:14px;color:${GREEN};font-weight:600">✓ ${pay.status === "paid_full" ? `Paid in full — ${money(pay.paid)}` : `${money(pay.paid)} paid today`}</span>
       </div>` : "";

  // Download Receipt only for a SUCCESSFUL payment (never for pending/failed) — Part 2/7
  const receiptBtn = (receiptUrl && (pay.status === "paid_full" || pay.status === "deposit"))
    ? btn(receiptUrl, "Download Receipt", "secondary") : "";

  // ── Main CTA (portal vs guest) ─────────────────────────────────────────────
  const mainCtaUrl = portalUrl || viewBookingUrl || `${appUrl}`;
  const mainCtaLabel = isSignedInPortal ? "View in Client Portal" : "View My Booking";

  // ── What happens next (3 steps, adapt to status) — Part 4 ───────────────────
  const steps = [];
  if (apptStatus !== "confirmed") {
    steps.push(["Appointment confirmation", "We'll email you once your requested time is confirmed."]);
  } else {
    steps.push(["You're on the schedule", "Your appointment is confirmed. We'll send a reminder before the shoot."]);
  }
  steps.push(["Prepare your property", "Make sure the property is photo-ready before the shoot."]);
  steps.push(["Receive your media", "We'll email you when your media is ready to view and download."]);
  const stepsHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    ${steps.map((s) => `<td valign="top" style="width:33.33%;padding:0 8px;font-family:${FONT}">
      <div style="font-size:14px;font-weight:600;color:${INK}">${escHtml(s[0])}</div>
      <div style="font-size:13px;color:${SUB};margin-top:4px;line-height:1.5">${escHtml(s[1])}</div>
    </td>`).join("")}
  </tr></table>`;

  // Property preparation guide — only when the form configured one (Part 4)
  const prepHtml = (prepGuide && prepGuide.url)
    ? `<div style="margin-top:12px">
         ${prepGuide.description ? `<div style="font-size:13px;color:${SUB};margin:0 0 8px;line-height:1.5">${escHtml(prepGuide.description)}</div>` : ""}
         ${btn(prepGuide.url, prepGuide.buttonLabel || "View Property Preparation Guide", "secondary")}
       </div>` : "";

  // ── Contact (Part 7) ───────────────────────────────────────────────────────
  const contactBits = [
    contactEmail ? `<a href="mailto:${escHtml(contactEmail)}" style="color:${primary};text-decoration:none">${escHtml(contactEmail)}</a>` : "",
    contactPhone ? `<a href="tel:${escHtml(String(contactPhone).replace(/[^\d+]/g, ""))}" style="color:${primary};text-decoration:none">${escHtml(contactPhone)}</a>` : "",
  ].filter(Boolean).join(" · ");

  // ── Subject + preheader ────────────────────────────────────────────────────
  const subjStreet = addr.streetLine || addr.full || "your property";
  const subject = apptStatus === "confirmed"
    ? `Your booking is confirmed | ${subjStreet}`
    : `Your booking request | ${subjStreet}`;
  const payPhrase = pay.status === "paid_full" ? `${money(pay.paid)} paid`
    : pay.status === "deposit" ? `${money(pay.paid)} deposit received`
    : pay.status === "free" ? "no payment required"
    : "";
  const preheader = [explain].concat(payPhrase ? [payPhrase] : []).join(" ");

  const sect = (title, inner) => `${sectionGap}
    <div style="font-size:13px;font-weight:600;color:${SUB};margin:0 0 8px">${escHtml(title)}</div>
    <div style="border:1px solid ${LINE};border-radius:10px;padding:14px 16px">${inner}</div>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:${FONT}">
<span style="display:none!important;opacity:0;color:transparent;height:0;width:0;overflow:hidden">${escHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid ${LINE};border-radius:14px;overflow:hidden">
  <tr><td style="padding:24px 28px 0;text-align:center">
    ${logoUrl ? `<img src="${escHtml(logoUrl)}" alt="${escHtml(bizName)}" height="30" style="height:30px;width:auto;display:inline-block">`
      : (bizName ? `<div style="font-size:16px;font-weight:700;color:${INK}">${escHtml(bizName)}</div>` : "")}
  </td></tr>
  <tr><td style="padding:18px 28px 28px">
    <div style="text-align:center">
      <div style="display:inline-block;width:44px;height:44px;line-height:44px;border-radius:999px;background:${GREENBG};color:${GREEN};font-size:22px;border:1px solid #bbf7d0">✓</div>
      <div style="font-size:22px;font-weight:700;color:${INK};margin:14px 0 6px">${escHtml(heading)}</div>
      <div style="font-size:14px;color:${SUB};line-height:1.55;max-width:440px;margin:0 auto">${escHtml(explain)}</div>
    </div>

    <div style="margin-top:20px;text-align:center">${btn(mainCtaUrl, mainCtaLabel, "primary")}${receiptBtn}</div>

    ${sect("Booking summary", `
      <div style="font-size:15px;font-weight:600;color:${INK}">${escHtml(addr.streetLine)}</div>
      ${addr.locality ? `<div style="font-size:13px;color:${SUB};margin-top:2px">${escHtml(addr.locality)}</div>` : ""}
      <div style="height:1px;background:${LINE};margin:12px 0"></div>
      ${apptHtml}
      ${calHtml}
      ${svcHtml ? `<div style="height:1px;background:${LINE};margin:12px 0"></div><div style="font-size:12px;color:${SUB};margin:0 0 4px">Services</div>${svcHtml}` : ""}
    `)}

    ${sect("Payment", `${paidBanner}<table style="border-collapse:collapse;width:100%">${payRows.join("")}</table>`)}

    ${sect("What happens next", `${stepsHtml}${prepHtml}`)}

    ${sectionGap}
    <div style="text-align:center;font-size:13px;color:${SUB}">
      ${bizName ? `Questions about your shoot? Contact ${escHtml(bizName)}${contactBits ? ":" : "."}` : "Questions about your shoot?"}
      ${contactBits ? `<div style="margin-top:4px">${contactBits}</div>` : ""}
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;

  return { subject, preheader, html };
}
