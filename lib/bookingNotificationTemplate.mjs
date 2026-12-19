// Pure renderer for the tenant "new booking" notification email (business-facing).
//
// NO I/O and NO imports — everything it needs is passed in (booking record,
// tenant, resolved catalog + form, resolved photographer name, app URL). This
// keeps the template unit-testable and previewable offline; all Firestore/env
// access stays in lib/notifyTeam.js.
//
// Nothing here is hardcoded to any one tenant: product names/prices come from
// the passed catalog, form questions from the passed form, branding/currency
// from the tenant/catalog. Monetary amounts are the authoritative stored values
// on the booking record (never recomputed from catalog prices).

export const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const isClock = (v) => typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v.trim());

// "14:30" → "2:30 PM". Non-clock labels (e.g. "morning") are title-cased and
// passed through unchanged so legacy time buckets still read correctly.
export function fmtTime(v) {
  if (!v) return "";
  const s = String(v).trim();
  if (!isClock(s)) return s.charAt(0).toUpperCase() + s.slice(1);
  const [h, m] = s.split(":").map((n) => parseInt(n, 10));
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

// Add minutes to a "HH:MM" clock string, returning a "HH:MM" clock string.
export function addMinutesToClock(clock, mins) {
  if (!isClock(clock)) return null;
  const [h, m] = clock.split(":").map((n) => parseInt(n, 10));
  let total = h * 60 + m + (Number(mins) || 0);
  total = ((total % 1440) + 1440) % 1440; // wrap within the day, never negative
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

// "2026-07-15" → "Wednesday, July 15"
export function fmtDate(d) {
  if (!d) return "";
  try {
    return new Date(d + "T12:00:00").toLocaleDateString("en-US", {
      weekday: "long", month: "long", day: "numeric",
    });
  } catch { return String(d); }
}

// "2026-07-15" → "July 15" (compact, for subject lines)
export function fmtShortDate(d) {
  if (!d) return "";
  try {
    return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
  } catch { return String(d); }
}

// Labels that strongly indicate a secret the business keeps inside the
// authenticated booking record, never in an email body (lockbox codes, alarm
// PINs, etc). Conservative — only redacts when the label clearly names a secret.
const CREDENTIAL_RE = /(lock\s?box|alarm|gate\s?code|door\s?code|access\s?code|garage\s?code|key\s?code|pass\s?code|password|\bpin\b|combo|combination)/i;

// ── Shared primitives (used by both the business email and the customer email,
//    so wording/number logic can't drift between them). ──────────────────────

// Build the one canonical address: a street line (incl. unit) + a locality line,
// with the unit guaranteed present exactly once (Part 6 fix #1 — no duplication).
export function buildAddress(booking) {
  const street = String(booking.address || "").trim();
  const unit   = String(booking.unit || "").trim();
  const locality = [booking.city, booking.state, booking.zip].map((x) => String(x || "").trim()).filter(Boolean).join(", ");
  let streetLine;
  if (street) {
    streetLine = unit && !new RegExp(`\\b${unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(street)
      ? `${street}, ${unit}` : street;
  } else {
    streetLine = String(booking.fullAddress || "").trim();
  }
  const full = booking.fullAddress || [streetLine, locality].filter(Boolean).join(", ");
  return { streetLine, locality, full };
}

// Resolve itemized line items (name + authoritative price) from the booking IDs
// against the tenant catalog. `includeNames` are the package's bundled services.
export function resolveLineItems(booking, catalog) {
  const pkgById      = new Map((catalog?.packages  || []).map((p) => [p.id, p]));
  const svcById      = new Map((catalog?.services  || []).map((s) => [s.id, s]));
  const addonById    = new Map((catalog?.addons    || []).map((a) => [a.id, a]));
  const retainerById = new Map((catalog?.retainers || []).map((r) => [r.id, r]));

  const pkgIds = booking.packageIds?.length ? booking.packageIds : (booking.packageId ? [booking.packageId] : []);
  const packages = pkgIds.map((id) => pkgById.get(id)).filter(Boolean).map((p) => ({
    name: p.name || "Package", price: p.price, includeNames: p.includeNames || [],
  }));
  const services = (booking.serviceIds || []).map((id) => svcById.get(id)).filter(Boolean)
    .map((s) => ({ name: s.name || "Service", price: s.price }));
  const addons = (booking.addonIds || []).map((id) => {
    const a = addonById.get(id);
    if (!a) return null;
    const qty = booking.itemOptionLabels?.[id];
    return { name: a.name || "Add-on", price: a.price, qty: qty ? String(qty) : "" };
  }).filter(Boolean);
  const retainers = (booking.retainerIds || []).map((id) => retainerById.get(id)).filter(Boolean)
    .map((r) => ({ name: r.name || "Retainer", price: r.price }));

  return { packages, services, addons, retainers };
}

// Authoritative payment figures straight off the stored booking record.
export function resolvePayment(booking) {
  const subtotal = (Number(booking.basePrice) || 0) + (Number(booking.addonPrice) || 0);
  const discount = (Number(booking.promoDiscount) || 0) + (Number(booking.partnerDiscount) || 0);
  const travel   = Number(booking.travelFee) || 0;
  const tax      = Number(booking.taxAmount) || 0;
  const tip      = Number(booking.tipAmount) || 0;
  const total    = Number(booking.totalPrice) || 0;
  const paid = booking.paidInFull
    ? total
    : (booking.depositPaid ? (Number(booking.depositAmount) || 0) : 0);
  const outstanding = Math.max(0, total - paid);
  const status = booking.paidInFull ? "paid_full"
    : booking.depositPaid ? "deposit"
    : booking.isFreeBooking ? "free"
    : "pending";
  return { subtotal, discount, travel, tax, tip, total, paid, outstanding, status };
}

// Appointment model: daytime + physical twilight share one booking/charge.
export function resolveAppointments(booking, durationMin) {
  const daytimeStart  = booking.shootTime || booking.preferredTimeSpecific || booking.preferredTime || "";
  const twilightStart = booking.twilightTime || "";
  const isTwilightOnly = !!twilightStart && (!daytimeStart || daytimeStart === twilightStart);
  const hasDaytime = !!daytimeStart && !isTwilightOnly;
  const appts = [];
  if (hasDaytime) appts.push({ kind: "daytime", label: "Daytime Photography", start: daytimeStart, sunset: false });
  if (twilightStart) appts.push({ kind: "twilight", label: "Twilight Photography", start: twilightStart, sunset: true });
  if (!appts.length) appts.push({ kind: "daytime", label: "Photography", start: daytimeStart || twilightStart, sunset: false });
  return appts.map((a) => ({
    ...a,
    end: isClock(a.start) ? addMinutesToClock(a.start, durationMin) : null,
    isTwilightOnly,
  }));
}

// Render booking-form answers as readable label→value rows. Preserves meaningful
// No/false; never emits raw field ids (Part 6 fix #2); redacts credential-like
// fields; splits out credential rows so the caller can show an access-link note.
export function resolveFormAnswers(booking, form) {
  const answers = (booking.customFields && typeof booking.customFields === "object") ? booking.customFields : {};
  const labelsAtBooking = (booking.customFieldLabels && typeof booking.customFieldLabels === "object") ? booking.customFieldLabels : {};

  const renderVal = (field, raw) => {
    if (Array.isArray(raw)) return raw.map((x) => String(x)).filter((x) => x.trim() !== "").join(", ");
    if (field?.type === "checkbox" || typeof raw === "boolean") {
      const truthy = raw === true || raw === "true" || raw === "yes" || raw === "Yes" || raw === 1 || raw === "1";
      return truthy ? "Yes" : "No";
    }
    return String(raw);
  };
  const answered = (field, raw) => {
    if (field?.type === "checkbox" || typeof raw === "boolean") return raw !== undefined && raw !== null;
    if (raw === undefined || raw === null) return false;
    if (Array.isArray(raw)) return raw.length > 0;
    return String(raw).trim() !== "";
  };

  const rows = [];
  let redactedCount = 0;
  const push = (label, field, raw) => {
    if (!answered(field, raw)) return;                       // skip unanswered optional fields
    if (CREDENTIAL_RE.test(label)) { redactedCount++; return; }
    rows.push({ label, value: renderVal(field, raw) });
  };

  const seen = new Set();
  (form?.customFields || []).forEach((f) => {
    seen.add(f.id);
    push(f.label || "Additional information", f, answers[f.id]);
  });
  // Answers whose field definition no longer exists: use the label stored at
  // booking time if we have one, else a readable fallback — NEVER the raw id.
  Object.keys(answers).forEach((k) => {
    if (seen.has(k)) return;
    const label = (labelsAtBooking[k] && String(labelsAtBooking[k]).trim()) || "Additional information";
    push(label, null, answers[k]);
  });

  return { rows, redactedCount };
}

export function renderBookingNotificationEmail({ booking, tenant, catalog = null, form = null, photographerName = "", appUrl = "" }) {
  const bizName = tenant?.branding?.businessName || tenant?.businessName || "KyoriaOS";
  const primary = tenant?.branding?.primaryColor || "#2563eb";
  const logoUrl = tenant?.branding?.logoUrl || tenant?.branding?.logo || "";
  const bc = catalog?.bookingConfig || tenant?.bookingConfig || {};
  const currency = catalog?.pricingConfig?.currencySymbol || "$";
  const money = (n) => {
    const v = Number(n) || 0;
    const neg = v < 0;
    const abs = Math.abs(v);
    return `${neg ? "–" : ""}${currency}${Number.isInteger(abs) ? abs.toLocaleString("en-US") : abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // ── Status model (payment ⟂ appointment, kept independent) ─────────────────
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
  const apptBadge = { confirmed: "Confirmed", pending: "Pending Approval", requested: "Requested" }[apptStatus];
  const payBadge = { paid_full: "Paid in Full", deposit: "Deposit Paid", free: "No Payment Required", pending: "Payment Pending" }[pay.status];

  // ── Address (canonical, unit present exactly once) ─────────────────────────
  const addr = buildAddress(booking);
  const directions = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr.full || addr.streetLine)}`;
  const propMeta = [booking.propertyType, booking.squareFootage ? `${Number(booking.squareFootage).toLocaleString("en-US")} sq ft` : ""].filter(Boolean).join(" · ");

  // ── Items / payment / form answers ─────────────────────────────────────────
  const items = resolveLineItems(booking, catalog);
  const { rows: formRows, redactedCount } = resolveFormAnswers(booking, form);
  const primaryName = items.packages[0]?.name || items.services[0]?.name || items.addons[0]?.name || "Booking";

  // ── Links ──────────────────────────────────────────────────────────────────
  const bookingUrl = booking.id ? `${appUrl}/dashboard/bookings/${booking.id}` : `${appUrl}/dashboard/bookings`;
  const primaryCta = approvalRequired && apptStatus !== "confirmed" ? "Review Booking Request" : "View Booking";

  // ── Subject + preheader ────────────────────────────────────────────────────
  const subjAddr = addr.streetLine || addr.full || "New property";
  const subjDate = fmtShortDate(booking.shootDate || booking.preferredDate);
  const subjKind = isTwilightOnly ? "Twilight booking" : (apptStatus === "pending" ? "Booking request" : "New booking");
  const subject = [subjKind, subjAddr, subjDate].filter(Boolean).join(" | ");
  const payPhrase = pay.status === "paid_full" ? `${money(pay.paid)} paid`
    : pay.status === "deposit" ? `${money(pay.paid)} deposit paid`
    : pay.status === "free" ? "no payment required"
    : "payment pending";
  const preheader = [booking.clientName, primaryName, payPhrase].filter(Boolean).join(" · ");

  // ── Style tokens ──────────────────────────────────────────────────────────
  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const INK = "#111827", SUB = "#6b7280", LINE = "#e5e7eb", GREEN = "#15803d", GREENBG = "#f0fdf4", AMBER = "#b45309", AMBERBG = "#fffbeb";
  const badge = (text, kind) => {
    const c = kind === "green" ? [GREEN, GREENBG, "#bbf7d0"]
      : kind === "amber" ? [AMBER, AMBERBG, "#fde68a"]
      : [SUB, "#f3f4f6", LINE];
    return `<span style="display:inline-block;font-size:12px;font-weight:600;color:${c[0]};background:${c[1]};border:1px solid ${c[2]};border-radius:999px;padding:3px 10px;margin:0 6px 6px 0">${escHtml(text)}</span>`;
  };
  const sectionTitle = (t) => `<div style="font-size:13px;font-weight:600;color:${SUB};margin:0 0 10px">${escHtml(t)}</div>`;
  const card = (inner) => `<div style="border:1px solid ${LINE};border-radius:10px;padding:14px 16px;margin:0 0 10px">${inner}</div>`;
  const sectionGap = `<div style="height:22px;line-height:22px">&nbsp;</div>`;

  // ── 2. Schedule ─────────────────────────────────────────────────────────────
  const scheduleCards = appts.map((a) => {
    const timeStr = a.start
      ? `${fmtTime(a.start)}${a.end ? ` – ${fmtTime(a.end)} (est.)` : ""}${booking.timezone ? ` ${escHtml(booking.timezone)}` : ""}`
      : "Time to be scheduled";
    const perStatus = apptStatus === "confirmed" ? badge("Confirmed", "green")
      : apptStatus === "pending" ? badge("Pending Approval", "amber")
      : badge("Requested", "neutral");
    return card(`
      <div style="font-size:15px;font-weight:600;color:${INK}">${escHtml(a.label)}</div>
      <div style="font-size:14px;color:${INK};margin-top:4px">${escHtml(fmtDate(booking.shootDate || booking.preferredDate)) || "Date to be scheduled"}</div>
      <div style="font-size:14px;color:${SUB};margin-top:2px">${timeStr}</div>
      ${a.sunset ? `<div style="font-size:12px;color:${SUB};margin-top:4px">Scheduled around local sunset</div>` : ""}
      ${photographerName ? `<div style="font-size:13px;color:${SUB};margin-top:6px">Photographer: <span style="color:${INK}">${escHtml(photographerName)}</span></div>` : ""}
      <div style="margin-top:8px">${perStatus}</div>`);
  }).join("");

  // ── 3. Client information ───────────────────────────────────────────────────
  const company = booking.clientCompany || booking.company || booking.brokerage || "";
  const clientRows = [
    booking.clientName ? `<div style="font-size:14px;font-weight:600;color:${INK}">${escHtml(booking.clientName)}</div>` : "",
    company ? `<div style="font-size:13px;color:${SUB};margin-top:2px">${escHtml(company)}</div>` : "",
    booking.clientPhone ? `<div style="font-size:14px;margin-top:6px"><a href="tel:${escHtml(String(booking.clientPhone).replace(/[^\d+]/g, ""))}" style="color:${primary};text-decoration:none">${escHtml(booking.clientPhone)}</a></div>` : "",
    booking.clientEmail ? `<div style="font-size:14px;margin-top:2px"><a href="mailto:${escHtml(booking.clientEmail)}" style="color:${primary};text-decoration:none">${escHtml(booking.clientEmail)}</a></div>` : "",
  ].filter(Boolean).join("");

  // ── 4. Property access & shoot notes ────────────────────────────────────────
  const notesRows = formRows.map((r) =>
    `<tr><td style="padding:4px 12px 4px 0;font-size:13px;color:${SUB};vertical-align:top;white-space:nowrap">${escHtml(r.label)}</td>
      <td style="padding:4px 0;font-size:14px;color:${INK}">${escHtml(r.value)}</td></tr>`).join("");
  const specialInstructions = booking.notes
    ? `<div style="margin-top:${formRows.length ? "10px" : "0"};font-size:13px;color:${SUB}">Special instructions</div>
       <div style="font-size:14px;color:${INK};white-space:pre-wrap;margin-top:2px">${escHtml(booking.notes)}</div>` : "";
  const accessNote = redactedCount
    ? `<div style="margin-top:${(formRows.length || booking.notes) ? "10px" : "0"};font-size:13px;color:${SUB}">🔒 Access instructions are available in the <a href="${bookingUrl}" style="color:${primary};text-decoration:none">booking details</a>.</div>` : "";
  const accessInner = [
    notesRows ? `<table style="border-collapse:collapse;width:100%">${notesRows}</table>` : "",
    specialInstructions, accessNote,
  ].filter(Boolean).join("");

  // ── 5. Services ordered ────────────────────────────────────────────────────
  const priceCell = (p) => (p === 0 || p) ? `<td style="padding:6px 0;text-align:right;font-size:14px;color:${INK};white-space:nowrap">${money(p)}</td>` : `<td style="padding:6px 0;text-align:right;font-size:13px;color:${SUB}">—</td>`;
  const svcRows = [];
  items.packages.forEach((p) => {
    svcRows.push(`<tr><td style="padding:6px 0;font-size:14px;font-weight:600;color:${INK}">${escHtml(p.name)}</td>${priceCell(p.price)}</tr>`);
    if (p.includeNames.length) svcRows.push(`<tr><td colspan="2" style="padding:0 0 6px;font-size:12px;color:${SUB}">Includes: ${escHtml(p.includeNames.join(", "))}</td></tr>`);
  });
  items.services.forEach((s) => svcRows.push(`<tr><td style="padding:6px 0;font-size:14px;color:${INK}">${escHtml(s.name)}</td>${priceCell(s.price)}</tr>`));
  items.addons.forEach((a) => svcRows.push(`<tr><td style="padding:6px 0;font-size:14px;color:${INK}">${escHtml(a.name)}${a.qty ? ` <span style="color:${SUB}">(${escHtml(a.qty)})</span>` : ""}</td>${priceCell(a.price)}</tr>`));
  items.retainers.forEach((r) => svcRows.push(`<tr><td style="padding:6px 0;font-size:14px;color:${INK}">${escHtml(r.name)} <span style="color:${SUB}">· Retainer</span></td>${priceCell(r.price)}</tr>`));
  const servicesInner = svcRows.length
    ? `<table style="border-collapse:collapse;width:100%">${svcRows.join("")}</table>`
    : `<div style="font-size:13px;color:${SUB}">No itemized services recorded.</div>`;

  // ── 6. Payment summary ─────────────────────────────────────────────────────
  const payLine = (label, value, opts = {}) =>
    `<tr><td style="padding:5px 0;font-size:14px;color:${opts.strong ? INK : SUB}">${escHtml(label)}</td>
      <td style="padding:5px 0;text-align:right;font-size:14px;${opts.strong ? "font-weight:700;" : ""}color:${opts.color || INK};white-space:nowrap">${escHtml(value)}</td></tr>`;
  const payLines = [];
  payLines.push(payLine("Subtotal", money(pay.subtotal)));
  if (pay.discount > 0) {
    const label = booking.promoCode ? `Discount (${booking.promoCode})` : "Discount";
    payLines.push(payLine(label, money(-pay.discount), { color: GREEN }));
  }
  if (pay.travel > 0) payLines.push(payLine("Travel fee", money(pay.travel)));
  if (pay.tax > 0)    payLines.push(payLine("Tax", money(pay.tax)));
  if (pay.tip > 0)    payLines.push(payLine("Tip", money(pay.tip)));
  payLines.push(`<tr><td colspan="2" style="padding:4px 0"><div style="border-top:1px solid ${LINE}"></div></td></tr>`);
  payLines.push(payLine("Order total", money(pay.total), { strong: true }));
  if (pay.status === "paid_full") payLines.push(payLine("Paid in full", money(pay.paid), { color: GREEN }));
  else if (pay.status === "deposit") {
    payLines.push(payLine("Deposit paid", money(pay.paid), { color: GREEN }));
    if (pay.outstanding > 0) payLines.push(payLine("Remaining balance", money(pay.outstanding), { color: AMBER }));
  } else if (pay.status === "free") payLines.push(payLine("Amount due", money(0), { color: GREEN }));
  else payLines.push(payLine("Amount due", money(pay.outstanding), { color: AMBER }));
  const paymentInner = `<table style="border-collapse:collapse;width:100%">${payLines.join("")}</table>`;

  // ── 7. Footer ─────────────────────────────────────────────────────────────
  const submittedAt = booking.createdAtLabel || "";
  const refShort = booking.id ? String(booking.id).slice(0, 8).toUpperCase() : "";
  const footerBits = [
    refShort ? `Ref ${escHtml(refShort)}` : "",
    booking.formName ? escHtml(booking.formName) : "",
    submittedAt ? `Submitted ${escHtml(submittedAt)}` : "",
  ].filter(Boolean).join(" · ");

  const btn = (href, label, kind) => {
    const bg = kind === "primary" ? primary : "#ffffff";
    const col = kind === "primary" ? "#ffffff" : INK;
    const bd = kind === "primary" ? primary : LINE;
    return `<a href="${href}" style="display:inline-block;background:${bg};color:${col};border:1px solid ${bd};text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;margin:0 8px 8px 0">${escHtml(label)}</a>`;
  };

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:${FONT}">
<span style="display:none!important;opacity:0;color:transparent;height:0;width:0;overflow:hidden">${escHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="620" cellpadding="0" cellspacing="0" style="max-width:620px;width:100%;background:#ffffff;border:1px solid ${LINE};border-radius:14px;overflow:hidden">
  <tr><td style="padding:22px 24px 0">
    <div>
      ${logoUrl ? `<img src="${escHtml(logoUrl)}" alt="${escHtml(bizName)}" height="26" style="height:26px;width:auto;display:inline-block;vertical-align:middle;margin-right:8px"> ` : ""}
      <span style="font-size:14px;font-weight:600;color:${INK};vertical-align:middle">${escHtml(bizName)}</span>
    </div>
  </td></tr>
  <tr><td style="padding:16px 24px 24px">
    <div style="font-size:20px;font-weight:700;color:${INK};margin:0 0 10px">New booking received</div>
    <div style="margin:0 0 14px">${badge(apptBadge, apptStatus === "confirmed" ? "green" : "amber")}${badge(payBadge, pay.status === "paid_full" || pay.status === "deposit" ? "green" : pay.status === "pending" ? "amber" : "neutral")}</div>

    <div style="font-size:18px;font-weight:700;color:${INK};line-height:1.35">${escHtml(addr.streetLine)}</div>
    ${addr.locality ? `<div style="font-size:14px;color:${SUB};margin-top:2px">${escHtml(addr.locality)}</div>` : ""}
    ${propMeta ? `<div style="font-size:13px;color:${SUB};margin-top:6px">${escHtml(propMeta)}</div>` : ""}

    <div style="margin-top:16px">${btn(bookingUrl, primaryCta, "primary")}${btn(directions, "Get Directions", "secondary")}</div>

    ${sectionGap}
    ${sectionTitle("Schedule")}
    ${scheduleCards}

    ${sectionGap}
    ${sectionTitle("Client")}
    ${card(clientRows || `<div style="font-size:13px;color:${SUB}">No contact details recorded.</div>`)}

    ${accessInner ? `${sectionGap}${sectionTitle("Property access & shoot notes")}${card(accessInner)}` : ""}

    ${sectionGap}
    ${sectionTitle("Services ordered")}
    ${card(servicesInner)}

    ${sectionGap}
    ${sectionTitle("Payment")}
    ${card(paymentInner)}

    ${sectionGap}
    <div style="text-align:center">${btn(bookingUrl, primaryCta, "primary")}</div>
  </td></tr>
  <tr><td style="padding:16px 24px;background:#fafafa;border-top:1px solid ${LINE}">
    <div style="font-size:12px;color:${SUB}">${footerBits || escHtml(bizName)}</div>
    <div style="font-size:11px;color:#9ca3af;margin-top:6px">You're receiving this because new-order notifications are enabled for your account.</div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;

  return { subject, preheader, html };
}
