// Pure renderer for the tenant "new booking" notification email.
//
// NO I/O and NO imports — everything it needs is passed in (booking record,
// tenant, the tenant's resolved catalog + form, the already-resolved assigned
// photographer name, and the app URL). This keeps the template testable and
// previewable offline, and keeps all Firestore/env access in lib/notifyTeam.js.
//
// Nothing here is hardcoded to any one tenant: product names/prices come from
// the passed catalog, form questions from the passed form, branding/currency
// from the tenant/catalog.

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

export function fmtDate(d) {
  if (!d) return "";
  try {
    return new Date(d + "T12:00:00").toLocaleDateString("en-US", {
      weekday: "long", month: "long", day: "numeric", year: "numeric",
    });
  } catch { return String(d); }
}

export function renderBookingNotificationEmail({ booking, tenant, catalog = null, form = null, photographerName = "", appUrl = "" }) {
  const bizName = tenant?.branding?.businessName || tenant?.businessName || "KyoriaOS";
  const primary = tenant?.branding?.primaryColor || "#3486cf";

  const pkgById      = new Map((catalog?.packages  || []).map((p) => [p.id, p]));
  const svcById      = new Map((catalog?.services  || []).map((s) => [s.id, s]));
  const addonById    = new Map((catalog?.addons    || []).map((a) => [a.id, a]));
  const retainerById = new Map((catalog?.retainers || []).map((r) => [r.id, r]));
  const currency     = catalog?.pricingConfig?.currencySymbol || "$";
  const money = (n) => {
    const v = Number(n) || 0;
    return `${currency}${Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // ── Property ────────────────────────────────────────────────────────────────
  const fullAddress = booking.fullAddress || booking.address || "New property";
  const directions  = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`;

  // ── Appointment(s) ──────────────────────────────────────────────────────────
  const durationMin   = Number(tenant?.bookingConfig?.availability?.defaultDuration) || 120;
  const daytimeStart  = booking.shootTime || booking.preferredTimeSpecific || booking.preferredTime || "";
  const twilightStart = booking.twilightTime || "";
  const shootDate     = booking.shootDate || booking.preferredDate || "";
  const isTwilightOnly = !!twilightStart && (!daytimeStart || daytimeStart === twilightStart);
  const hasDaytime     = !!daytimeStart && !isTwilightOnly;

  const apptBlock = (title, start, note) => {
    const startDisp = fmtTime(start);
    const endClock  = isClock(start) ? addMinutesToClock(start, durationMin) : null;
    const completion = endClock ? ` – ${fmtTime(endClock)} (est.)` : "";
    return `
      <div style="margin:0 0 10px;padding:12px 14px;background:#f8fafc;border:1px solid #e5e9f0;border-radius:8px">
        <div style="font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:${primary};font-weight:700;margin-bottom:4px">${escHtml(title)}</div>
        <div style="font-weight:600;color:#111">${escHtml(fmtDate(shootDate)) || "To be scheduled"}</div>
        ${start ? `<div style="color:#334;margin-top:2px">${escHtml(startDisp)}${completion}</div>` : ""}
        ${note ? `<div style="color:#8a6d3b;font-size:12px;margin-top:4px">${escHtml(note)}</div>` : ""}
      </div>`;
  };

  let apptHtml = "";
  if (hasDaytime)   apptHtml += apptBlock("Daytime shoot", daytimeStart, "");
  if (twilightStart) apptHtml += apptBlock(
    isTwilightOnly ? "Twilight shoot" : "Twilight shoot (2nd appointment)",
    twilightStart,
    "Arrival time calculated automatically from the local sunset for this property and date.",
  );
  if (!apptHtml) apptHtml = apptBlock("Appointment", daytimeStart || twilightStart, "");
  if (photographerName) {
    apptHtml += `<div style="color:#555;font-size:13px;margin-top:2px"><strong>Assigned photographer:</strong> ${escHtml(photographerName)}</div>`;
  }

  // ── Services ────────────────────────────────────────────────────────────────
  const serviceRows = [];
  const pkgIds = booking.packageIds?.length ? booking.packageIds : (booking.packageId ? [booking.packageId] : []);
  pkgIds.forEach((id) => {
    const p = pkgById.get(id);
    if (!p) return;
    const incl = (p.includeNames || []).length
      ? `<div style="color:#888;font-size:12px;margin-top:3px">Includes: ${escHtml((p.includeNames || []).join(", "))}</div>`
      : "";
    serviceRows.push(`<tr><td style="padding:8px 0;border-bottom:1px solid #eee">
      <strong>${escHtml(p.name || "Package")}</strong> <span style="color:#aaa">· Package</span>${incl}</td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(p.price)}</td></tr>`);
  });
  (booking.serviceIds || []).forEach((id) => {
    const s = svcById.get(id);
    if (!s) return;
    serviceRows.push(`<tr><td style="padding:8px 0;border-bottom:1px solid #eee">${escHtml(s.name || "Service")}</td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(s.price)}</td></tr>`);
  });
  (booking.addonIds || []).forEach((id) => {
    const a = addonById.get(id);
    if (!a) return;
    const qtyLabel = booking.itemOptionLabels?.[id];
    const qty = qtyLabel ? ` <span style="color:#888">(${escHtml(String(qtyLabel))})</span>` : "";
    serviceRows.push(`<tr><td style="padding:8px 0;border-bottom:1px solid #eee">${escHtml(a.name || "Add-on")}${qty} <span style="color:#aaa">· Add-on</span></td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(a.price)}</td></tr>`);
  });
  (booking.retainerIds || []).forEach((id) => {
    const r = retainerById.get(id);
    if (!r) return;
    serviceRows.push(`<tr><td style="padding:8px 0;border-bottom:1px solid #eee">${escHtml(r.name || "Retainer")} <span style="color:#aaa">· Retainer</span></td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(r.price)}</td></tr>`);
  });
  const servicesHtml = serviceRows.length
    ? `<table style="width:100%;border-collapse:collapse;font-size:14px">${serviceRows.join("")}</table>`
    : `<p style="color:#888;font-size:13px;margin:0">No itemized services recorded.</p>`;

  // ── Booking form responses ──────────────────────────────────────────────────
  const answers = (booking.customFields && typeof booking.customFields === "object") ? booking.customFields : {};
  const formRows = [];
  const seen = new Set();
  const renderAnswer = (field, raw) => {
    if (Array.isArray(raw)) return raw.map((x) => escHtml(String(x))).join(", ");
    if (field?.type === "checkbox" || typeof raw === "boolean") {
      const truthy = raw === true || raw === "true" || raw === "yes" || raw === "Yes" || raw === 1 || raw === "1";
      return truthy ? "Yes" : "No"; // preserve a meaningful "No"/false
    }
    return escHtml(String(raw));
  };
  const isAnswered = (field, raw) => {
    if (field?.type === "checkbox" || typeof raw === "boolean") return raw !== undefined && raw !== null;
    if (raw === undefined || raw === null) return false;
    if (Array.isArray(raw)) return raw.length > 0;
    return String(raw).trim() !== "";
  };
  (form?.customFields || []).forEach((field) => {
    seen.add(field.id);
    const raw = answers[field.id];
    if (!isAnswered(field, raw)) return;
    formRows.push([escHtml(field.label || field.id), renderAnswer(field, raw)]);
  });
  Object.keys(answers).forEach((k) => {
    if (seen.has(k)) return;
    const raw = answers[k];
    if (!isAnswered(null, raw)) return;
    formRows.push([escHtml(k), renderAnswer(null, raw)]);
  });
  const formHtml = formRows.length
    ? `<table style="width:100%;border-collapse:collapse;font-size:14px">${formRows.map(
        ([l, v]) => `<tr><td style="padding:7px 0;border-bottom:1px solid #eee;color:#888;width:45%;vertical-align:top">${l}</td>
          <td style="padding:7px 0;border-bottom:1px solid #eee;font-weight:500">${v}</td></tr>`,
      ).join("")}</table>`
    : "";

  // ── Payment summary ─────────────────────────────────────────────────────────
  const subtotal = (Number(booking.basePrice) || 0) + (Number(booking.addonPrice) || 0);
  const payRows = [];
  const payRow = (label, value, opts = {}) => payRows.push(
    `<tr><td style="padding:6px 0;color:${opts.muted ? "#888" : "#555"}">${escHtml(label)}</td>
      <td style="padding:6px 0;text-align:right;${opts.bold ? "font-weight:700;" : ""}${opts.color ? `color:${opts.color};` : ""}white-space:nowrap">${escHtml(value)}</td></tr>`);
  payRow("Subtotal", money(subtotal));
  if (Number(booking.promoDiscount) > 0)
    payRow(`Promo discount${booking.promoCode ? ` (${booking.promoCode})` : ""}`, `– ${money(booking.promoDiscount)}`, { color: "#2e7d32" });
  if (Number(booking.partnerDiscount) > 0)
    payRow(`Discount${booking.partnerDiscountLabel ? ` (${booking.partnerDiscountLabel})` : ""}`, `– ${money(booking.partnerDiscount)}`, { color: "#2e7d32" });
  if (Number(booking.travelFee) > 0)  payRow("Travel fee", money(booking.travelFee));
  if (Number(booking.tipAmount) > 0)  payRow("Tip", money(booking.tipAmount));
  payRow("Total", money(booking.totalPrice), { bold: true });
  const paidAmount = booking.paidInFull
    ? Number(booking.totalPrice) || 0
    : (booking.depositPaid ? (Number(booking.depositAmount) || 0) : 0);
  payRow("Amount paid", money(paidAmount), { color: primary });
  const outstanding = (Number(booking.totalPrice) || 0) - paidAmount;
  if (outstanding > 0) payRow("Outstanding balance", money(outstanding), { bold: true });
  const payStatus = booking.paidInFull ? "Paid in full"
    : booking.depositPaid ? "Deposit paid — balance due"
    : booking.isFreeBooking ? "No payment required"
    : "Awaiting payment";
  const paymentHtml = `
    <table style="width:100%;border-collapse:collapse;font-size:14px">${payRows.join("")}</table>
    <div style="margin-top:8px;font-size:13px;color:#555"><strong>Status:</strong> ${escHtml(payStatus)}</div>`;

  // ── View / edit ────────────────────────────────────────────────────────────
  const bookingUrl = booking.id ? `${appUrl}/dashboard/bookings/${booking.id}` : `${appUrl}/dashboard/bookings`;

  const section = (title, inner) => inner ? `
    <tr><td style="padding:18px 0 0">
      <div style="font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:#99a;font-weight:700;margin-bottom:8px;border-bottom:2px solid ${primary};padding-bottom:4px">${escHtml(title)}</div>
      ${inner}
    </td></tr>` : "";

  const customerHtml = `
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      ${booking.clientName  ? `<tr><td style="padding:5px 0;color:#888;width:30%">Name</td><td style="padding:5px 0;font-weight:500">${escHtml(booking.clientName)}</td></tr>` : ""}
      ${booking.clientEmail ? `<tr><td style="padding:5px 0;color:#888">Email</td><td style="padding:5px 0"><a href="mailto:${escHtml(booking.clientEmail)}" style="color:${primary}">${escHtml(booking.clientEmail)}</a></td></tr>` : ""}
      ${booking.clientPhone ? `<tr><td style="padding:5px 0;color:#888">Phone</td><td style="padding:5px 0"><a href="tel:${escHtml(booking.clientPhone)}" style="color:${primary}">${escHtml(booking.clientPhone)}</a></td></tr>` : ""}
    </table>`;

  const propertyHtml = `
    <div style="font-size:14px;color:#111;font-weight:500">${escHtml(fullAddress)}</div>
    ${booking.unit ? `<div style="font-size:13px;color:#555;margin-top:2px">Unit / Apt / Suite: ${escHtml(booking.unit)}</div>` : ""}
    ${booking.propertyType ? `<div style="font-size:13px;color:#555;margin-top:2px">Type: ${escHtml(booking.propertyType)}</div>` : ""}
    ${booking.squareFootage ? `<div style="font-size:13px;color:#555;margin-top:2px">Square footage: ${escHtml(String(booking.squareFootage))}</div>` : ""}
    <div style="margin-top:8px"><a href="${directions}" style="color:${primary};font-size:13px;font-weight:600;text-decoration:none">→ Get directions</a></div>`;

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;background:#f3f5f8;padding:24px 0">
      <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e9f0">
        <div style="padding:24px 28px;border-bottom:1px solid #eef1f5">
          <div style="font-size:13px;color:#99a;letter-spacing:.04em;text-transform:uppercase;font-weight:700">${escHtml(bizName)}</div>
          <h1 style="font-family:Georgia,serif;color:${primary};font-size:22px;margin:6px 0 0">New booking received</h1>
          ${booking.formName ? `<div style="color:#888;font-size:13px;margin-top:4px">via ${escHtml(booking.formName)}</div>` : ""}
        </div>
        <div style="padding:8px 28px 24px">
          <div style="text-align:center;margin:18px 0 6px">
            <a href="${bookingUrl}" style="display:inline-block;background:${primary};color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 28px;border-radius:8px">View &amp; edit booking</a>
          </div>
          <table style="width:100%;border-collapse:collapse">
            ${section("Customer", customerHtml)}
            ${section("Property", propertyHtml)}
            ${section("Appointment", apptHtml)}
            ${section("Services", servicesHtml)}
            ${formHtml ? section("Booking form responses", formHtml) : ""}
            ${section("Payment summary", paymentHtml)}
            ${booking.notes ? section("Notes", `<div style="font-size:14px;color:#333;white-space:pre-wrap">${escHtml(booking.notes)}</div>`) : ""}
          </table>
        </div>
        <div style="padding:16px 28px;background:#fafbfc;border-top:1px solid #eef1f5">
          <p style="color:#aab;font-size:11px;margin:0">${escHtml(bizName)} · You're receiving this because new-order notifications are enabled for your account.</p>
        </div>
      </div>
    </div>`;

  const subjectAddr = fullAddress.length > 60 ? fullAddress.slice(0, 57) + "…" : fullAddress;
  const subject = `New booking${booking.clientName ? ` — ${booking.clientName}` : ""} · ${subjectAddr}`;

  return { subject, html };
}
