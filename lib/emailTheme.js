// ─────────────────────────────────────────────────────────────────────────────
// SHARED TRANSACTIONAL EMAIL DESIGN SYSTEM
// ─────────────────────────────────────────────────────────────────────────────
//
// One modern, white-label design system for every customer-facing KyoriaOS
// email (booking confirmations, receipts, invoices, reminders, reschedules,
// cancellations, delivery). Matches the redesigned booking experience:
//   • modern sans-serif typography — NO serif headings
//   • 16px readable body, 600px max width, mobile-first
//   • dynamic tenant colors + logo, professional spacing, subtle borders
//   • high-contrast primary buttons
//   • Gmail / Outlook / Apple Mail compatible (table layout, inline styles,
//     system font stack — no webfonts, which these clients strip)
//
// Pure functions only: no I/O. lib/email.js composes these and sends via Resend;
// preview tooling renders them with sample data and never sends.

// System font stack: renders consistently across Gmail/Outlook/Apple Mail
// without depending on a webfont (which most clients drop).
export const FONT_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const COLORS = {
  ink: "#0f172a",        // headings (high-contrast navy)
  body: "#334155",       // body text (slightly darker for readability)
  muted: "#5b6472",      // secondary text (darker — better small-text contrast)
  faint: "#747d8c",      // tertiary / footnotes (darker than before)
  border: "#e5e7eb",
  hairline: "#f0f0f0",
  surface: "#f8fafc",    // card / panel fill
  page: "#eff6ff",       // outer page background (soft blue)
  blueCard: "#f0f6ff",   // soft-blue appointment card fill
  blueBorder: "#dbeafe", // appointment card border
  success: "#16a34a",
  successBg: "#ecfdf5",
  warn: "#d97706",
  warnBg: "#fffbeb",
  danger: "#dc2626",
  white: "#ffffff",
};

const DEFAULT_PRIMARY = "#3486cf";
const DEFAULT_ACCENT = "#c9a96e";

// ── Escaping / sanitation ───────────────────────────────────────────────────
export function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Strip any placeholder token that never got resolved so a customer NEVER sees
// a raw {{address}}, {{clientName}}, etc. Run this last, on the fully assembled
// template body, as a safety net over applyPlaceholders.
export function stripUnresolvedPlaceholders(html) {
  return String(html || "")
    // {{var}} and {{ var }} tokens
    .replace(/\{\{\s*[\w.]+\s*\}\}/g, "")
    // [[ ... ]] conditional blocks that were never expanded
    .replace(/\[\[[\s\S]*?\]\]/g, "")
    // collapse the whitespace/orphan punctuation a removed token can leave
    .replace(/[ \t]{2,}/g, " ");
}

// ── Formatting ────────────────────────────────────────────────────────────────

// Short, human booking reference — mirrors the confirmation page
// (id.slice(0,8).toUpperCase()). Backend IDs are preserved everywhere; this is
// display-only. Returns "" for an empty id so callers can conditionally render.
export function shortBookingRef(id) {
  const raw = String(id || "").replace(/[^a-zA-Z0-9]/g, "");
  if (!raw) return "";
  return raw.slice(0, 8).toUpperCase();
}

// First name for greetings: the leading token of a full name, trimmed. Falls
// back to `fallback` ("there") when no usable name is present. Never returns a
// raw UUID / token (strips anything that isn't a plain word).
export function firstName(fullName, fallback = "there") {
  const first = String(fullName || "").trim().split(/\s+/)[0] || "";
  // Reject tokens that look like an id/handle rather than a name.
  if (!first || /[@{}]|^[0-9a-f]{12,}$/i.test(first)) return fallback;
  return first;
}

// Money from DOLLARS → always 2 decimals, thousands separators ($0.5 → $0.50).
export function fmtMoney(dollars) {
  const n = Number(dollars);
  if (!Number.isFinite(n)) return "$0.00";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

// Money from CENTS (Stripe-authoritative amounts).
export function fmtMoneyCents(cents) {
  const n = Math.round(Number(cents) || 0) / 100;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

// Format a date-only value ("YYYY-MM-DD") for display WITHOUT a UTC day-shift.
// Anchoring at noon makes the calendar date stable across every US timezone and
// server tz (Vercel runs UTC), fixing the "shows one day early" bug. A full ISO
// timestamp is parsed as-is.
export function fmtDate(dateStr, { weekday = true } = {}) {
  if (!dateStr) return "";
  const s = String(dateStr);
  const anchored = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00` : s;
  const d = new Date(anchored);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    ...(weekday ? { weekday: "long" } : {}),
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

// Stored shoot times are already the property's local wall-clock time, so we
// format 12-hour directly — no timezone conversion (that is handled at calendar
// level). tz is accepted only for an optional label.
export function fmtTime12(t) {
  if (!t || typeof t !== "string") return t || "";
  const [hStr, mStr] = t.split(":");
  let h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return "";
  const m = mStr || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  if (h > 12) h -= 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}

// Combined appointment line: "Thursday, December 25, 2026 · 2:00 PM"
export function fmtAppointment(dateStr, timeStr) {
  const date = fmtDate(dateStr);
  const time = fmtTime12(timeStr);
  if (date && time) return `${date} · ${time}`;
  return date || time || "";
}

// ── Branding resolution ───────────────────────────────────────────────────────
export function brandOf(tenant = {}) {
  const b = tenant.branding || {};
  return {
    primary: b.primaryColor || DEFAULT_PRIMARY,
    accent: b.accentColor || DEFAULT_ACCENT,
    name: b.businessName || tenant.businessName || "KyoriaOS",
    logoUrl: b.logoUrl || "",
    email: b.email || tenant.ownerEmail || "",
    phone: b.phone || "",
  };
}

// ── Component primitives (all return inline-styled, table-safe HTML) ──────────

// Page heading — sans-serif, high-contrast, NO serif.
export function heading(text, { size = 24 } = {}) {
  return `<h1 style="margin:0 0 6px;font-family:${FONT_STACK};color:${COLORS.ink};font-size:${size}px;line-height:1.25;font-weight:700;letter-spacing:-0.01em">${escHtml(text)}</h1>`;
}

export function subheading(text) {
  return `<p style="margin:0 0 20px;font-family:${FONT_STACK};color:${COLORS.muted};font-size:14px">${escHtml(text)}</p>`;
}

export function paragraph(html, { color = COLORS.body } = {}) {
  return `<p style="margin:0 0 16px;font-family:${FONT_STACK};color:${color};font-size:16px;line-height:1.6">${html}</p>`;
}

// High-contrast primary button (filled with tenant primary). Defaults to
// full-width for a dominant, tappable CTA; pass fullWidth:false for inline.
export function primaryButton({ href, label, color, fullWidth = true }) {
  if (!href) return "";
  const bg = color || DEFAULT_PRIMARY;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px;${fullWidth ? "width:100%" : ""}">
    <tr><td align="center" style="border-radius:8px;background:${bg}">
      <a href="${escHtml(href)}" style="display:${fullWidth ? "block" : "inline-block"};font-family:${FONT_STACK};color:#ffffff;font-size:16px;font-weight:600;line-height:1;padding:15px 30px;border-radius:8px;text-decoration:none;text-align:center">${escHtml(label)}</a>
    </td></tr>
  </table>`;
}

// Secondary / outline button.
export function outlineButton({ href, label, color }) {
  if (!href) return "";
  const c = color || DEFAULT_PRIMARY;
  return `<a href="${escHtml(href)}" style="display:inline-block;font-family:${FONT_STACK};background:#ffffff;border:1px solid ${c};color:${c};font-size:14px;font-weight:600;padding:11px 22px;border-radius:8px;text-decoration:none">${escHtml(label)}</a>`;
}

// Status pill — tone: success | warn | neutral.
export function statusPill(text, tone = "neutral") {
  const map = {
    success: { bg: COLORS.successBg, fg: "#15803d" },
    warn: { bg: COLORS.warnBg, fg: "#b45309" },
    neutral: { bg: COLORS.surface, fg: COLORS.muted },
  };
  const c = map[tone] || map.neutral;
  return `<span style="display:inline-block;font-family:${FONT_STACK};background:${c.bg};color:${c.fg};font-size:13px;font-weight:600;padding:5px 12px;border-radius:999px">${escHtml(text)}</span>`;
}

// A labeled detail table. rows = [{ label, value, strong?, color? }].
// Empty / nullish values are dropped so nothing renders "undefined".
// Row separators are OFF by default (cleaner, fewer hairlines); pass
// { dividers: true } for a classic ruled table.
export function detailTable(rows = [], { dividers = false } = {}) {
  const body = rows
    .filter((r) => r && r.value != null && r.value !== "")
    .map((r, i, arr) => {
      const last = i === arr.length - 1;
      const bb = (dividers && !last) ? `border-bottom:1px solid ${COLORS.hairline};` : "";
      const valStyle = `padding:9px 0;${bb}text-align:right;font-family:${FONT_STACK};font-size:14px;${r.strong ? "font-weight:700;" : "font-weight:500;"}${r.color ? `color:${r.color};` : `color:${COLORS.ink};`}`;
      const labStyle = `padding:9px 0;${bb}font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};vertical-align:top`;
      return `<tr><td style="${labStyle}">${escHtml(r.label)}</td><td style="${valStyle}">${r.html ? r.value : escHtml(r.value)}</td></tr>`;
    })
    .join("");
  if (!body) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px">${body}</table>`;
}

// A soft panel / callout box.
export function panel(innerHtml, { bg = COLORS.surface, border = COLORS.border } = {}) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td style="background:${bg};border:1px solid ${border};border-radius:12px;padding:18px 20px">${innerHtml}</td></tr></table>`;
}

// Emphasised amount block (big primary-colored figure with a label).
export function amountBlock({ label, amount, color, sublabel }) {
  return panel(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td style="font-family:${FONT_STACK};color:${COLORS.ink};font-size:15px;font-weight:700">${escHtml(label)}</td>
        <td style="text-align:right;font-family:${FONT_STACK};color:${color || DEFAULT_PRIMARY};font-size:22px;font-weight:700">${escHtml(amount)}</td>
      </tr>
      ${sublabel ? `<tr><td colspan="2" style="padding-top:6px;font-family:${FONT_STACK};font-size:13px">${sublabel}</td></tr>` : ""}
    </table>`
  );
}

export function divider() {
  return `<div style="height:1px;background:${COLORS.border};margin:24px 0"></div>`;
}

// Small uppercase section label — introduces a group of details with intentional
// spacing instead of a ruled divider.
export function sectionLabel(text) {
  return `<p style="margin:26px 0 10px;font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.faint}">${escHtml(text)}</p>`;
}

// Soft-blue rounded appointment card: groups the property address, date and time
// into one prominent, scannable block (mirrors the booking experience). Carries
// NO pricing — safe for every recipient. `extra` = optional rows [{label,value,html?}].
export function appointmentCard({ address, date, time, color, extra = [] } = {}) {
  const accent = color || DEFAULT_PRIMARY;
  const when = [date, time].filter(Boolean).join("&nbsp;&nbsp;·&nbsp;&nbsp;");
  const extraRows = (Array.isArray(extra) ? extra : [])
    .filter((r) => r && r.value != null && r.value !== "")
    .map((r) => `<tr>
        <td style="padding:6px 14px 0 0;font-family:${FONT_STACK};color:${COLORS.muted};font-size:13px;vertical-align:top;white-space:nowrap">${escHtml(r.label)}</td>
        <td style="padding:6px 0 0;font-family:${FONT_STACK};color:${COLORS.body};font-size:14px;font-weight:500">${r.html ? r.value : escHtml(r.value)}</td>
      </tr>`).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px">
    <tr><td style="background:${COLORS.blueCard};border:1px solid ${COLORS.blueBorder};border-radius:14px;padding:20px 22px">
      ${address ? `<p style="margin:0 0 ${when || extraRows ? "12px" : "0"};font-family:${FONT_STACK};color:${COLORS.ink};font-size:17px;font-weight:700;line-height:1.35">${escHtml(address)}</p>` : ""}
      ${when ? `<p style="margin:0;font-family:${FONT_STACK};color:${COLORS.body};font-size:15px;font-weight:600"><span style="color:${accent}">📅</span>&nbsp;&nbsp;${when}</p>` : ""}
      ${extraRows ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:10px">${extraRows}</table>` : ""}
    </td></tr>
  </table>`;
}

// ── The shell ─────────────────────────────────────────────────────────────────
// Wraps any composed body with the branded header (logo band) + footer. The
// footer carries tenant contact when available. Output is a full HTML document.
export function emailShell(body, tenant = {}, { heroHtml = "" } = {}) {
  const brand = brandOf(tenant);
  const logo = brand.logoUrl
    ? `<img src="${escHtml(brand.logoUrl)}" alt="${escHtml(brand.name)}" style="height:auto;max-height:44px;max-width:220px;width:auto;display:inline-block" />`
    : `<span style="font-family:${FONT_STACK};color:${brand.primary};font-size:20px;font-weight:700;letter-spacing:0.02em">${escHtml(brand.name)}</span>`;

  const contactBits = [brand.email ? escHtml(brand.email) : "", brand.phone ? escHtml(brand.phone) : ""]
    .filter(Boolean)
    .join("&nbsp;&nbsp;·&nbsp;&nbsp;");

  const footer = `
    ${contactBits ? `<p style="margin:0 0 8px;font-family:${FONT_STACK};font-size:12px;color:${COLORS.muted}">${escHtml(brand.name)}&nbsp;&nbsp;·&nbsp;&nbsp;${contactBits}</p>` : `<p style="margin:0 0 8px;font-family:${FONT_STACK};font-size:12px;color:${COLORS.muted}">${escHtml(brand.name)}</p>`}
    <p style="margin:0;font-family:${FONT_STACK};font-size:12px;color:${COLORS.faint}">Powered by KyoriaOS</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escHtml(brand.name)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.page};font-family:${FONT_STACK};color:${COLORS.body};-webkit-font-smoothing:antialiased">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.page}">
    <tr><td align="center" style="padding:32px 12px">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${COLORS.white};border-radius:16px;overflow:hidden;border:1px solid ${COLORS.border};border-top:4px solid ${brand.primary}">
        <tr><td style="background:${COLORS.white};padding:18px 36px;text-align:center">${logo}</td></tr>
        ${heroHtml ? `<tr><td style="padding:0">${heroHtml}</td></tr>` : ""}
        <tr><td style="padding:${heroHtml ? "28px" : "8px"} 36px 34px">${body}</td></tr>
        <tr><td style="padding:22px 36px;border-top:1px solid ${COLORS.border};text-align:center">${footer}</td></tr>
      </table>
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px"><tr><td style="padding:16px 36px;text-align:center"></td></tr></table>
    </td></tr>
  </table>
</body>
</html>`;
}
