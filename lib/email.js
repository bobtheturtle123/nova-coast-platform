import { Resend } from "resend";

import { getAppUrl } from "@/lib/appUrl";
import { trackNotification } from "@/lib/usageTracking";
import { buildReceiptHtml, buildReceiptSubject } from "@/lib/receiptTemplate";
import { externalSideEffectsAllowed } from "@/lib/sandboxGuard";
import { canViewPricing } from "@/lib/pricingVisibility";
import {
  FONT_STACK, COLORS,
  escHtml, stripUnresolvedPlaceholders,
  shortBookingRef, firstName, fmtMoney, fmtDate, fmtTime12, fmtAppointment,
  brandOf, emailShell,
  heading, paragraph, primaryButton, outlineButton, statusPill,
  detailTable, panel, amountBlock, divider, appointmentCard, sectionLabel,
} from "@/lib/emailTheme";

// Google Maps "get directions" link for a property address.
function directionsUrl(addr) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr || "")}`;
}

const APP_URL = getAppUrl();

// Tenant mail is sent from a shared no-reply address (RESEND_FROM_EMAIL), and
// replies are NOT forwarded to the tenant. So recipient copy must never tell
// people to "reply to this email" — point them at the tenant's real contact
// (brandOf -> name/email/phone) instead. Falls back to just the brand name when
// the tenant hasn't configured a contact email/phone.
function contactTarget(brand) {
  const name = escHtml(brand?.name || "us");
  const bits = [];
  if (brand?.email) bits.push(escHtml(brand.email));
  if (brand?.phone) bits.push(escHtml(brand.phone));
  return bits.length ? `${name} at ${bits.join(" or ")}` : name;
}

function serverSanitizeHtml(html) {
  if (!html || typeof html !== "string") return "";
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[\s\S]*?>/gi, "")
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, "")
    .replace(/javascript\s*:/gi, "");
}

// Derive a readable plain-text version from HTML. Multipart (HTML + text) mail
// scores notably better with spam filters than HTML-only, which is a common
// reason legitimate mail lands in spam.
function htmlToPlainText(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&#39;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
}

async function safeSend(payload) {
  // Optional per-tenant usage attribution. Callers may set `usageTenantId` so the
  // send is counted against that tenant; it is NOT a Resend field, so strip it
  // out of the payload before composing the message.
  const { usageTenantId = null, ...mail } = payload || {};

  // Preview capture: when a preview harness sets this global, record the fully
  // composed payload (HTML/subject) and return without sending. Only ever set by
  // local preview tooling — never in production, so this is inert at runtime.
  if (globalThis.__EMAIL_PREVIEW_SINK) {
    globalThis.__EMAIL_PREVIEW_SINK.push(mail);
    return { id: "preview-captured" };
  }
  // Sandbox safety: never deliver a real email during preview/sandbox testing.
  // Not counted — nothing was attempted against the real provider.
  if (!externalSideEffectsAllowed()) {
    console.warn("[email] suppressed by sandbox guard (preview testing) - to:", mail?.to);
    return;
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.warn("[email] RESEND_API_KEY not set - email skipped"); return; }

  // A real delivery is now being attempted against the provider.
  trackNotification("email", "attempted", usageTenantId);

  // Always send multipart — add a text/plain part when the caller only gave HTML.
  const withText = (!mail.text && mail.html)
    ? { ...mail, text: htmlToPlainText(mail.html) }
    : mail;
  // Stamp a unique X-Entity-Ref-ID on every message so Resend never collapses
  // two identical emails (e.g. re-sending the same gallery delivery) into one.
  const uniqueRef = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const finalPayload = {
    ...withText,
    headers: { ...(withText.headers || {}), "X-Entity-Ref-ID": uniqueRef },
  };
  const { data, error } = await new Resend(key).emails.send(finalPayload);
  if (error) {
    console.error("[email] Resend rejected send - from:", mail.from, "| to:", mail.to, "| error:", JSON.stringify(error));
    trackNotification("email", "failed", usageTenantId);
    throw new Error(`Email delivery failed: ${error.message || JSON.stringify(error)}`);
  }
  console.log("[email] Sent OK - id:", data?.id, "| to:", mail.to);
  trackNotification("email", "sent", usageTenantId);
  return data;
}

// Substitute {{var}} placeholders and expand [[ … {{var}} … ]] conditional
// blocks (dropped when any inner var is empty). Values are HTML-escaped first.
// The shared shell also runs stripUnresolvedPlaceholders as a final safety net,
// so a customer never sees a raw {{token}} even if a template uses an unknown
// variable or a dotted key this matcher doesn't cover.
function applyPlaceholders(str, vars) {
  const safeVars = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, escHtml(v)]));
  const withConditionals = (str || "").replace(/\[\[([^\]]*?)\]\]/gs, (_, inner) => {
    const allFilled = [...inner.matchAll(/\{\{(\w+)\}\}/g)].every(([, k]) => safeVars[k]);
    return allFilled ? inner.replace(/\{\{(\w+)\}\}/g, (_, k) => safeVars[k] ?? "") : "";
  });
  return withConditionals.replace(/\{\{(\w+)\}\}/g, (_, k) => safeVars[k] ?? "");
}

// Shared wrapper used by every sender. Strips any unresolved placeholder from
// the composed body (global safety net), then applies the branded shell.
function emailWrapper(body, tenant = {}, opts = {}) {
  return emailShell(stripUnresolvedPlaceholders(body), tenant, opts);
}

// Redact any currency amount embedded in free text (client notes, custom
// messages) so a recipient without pricing permission never sees a price that
// was typed into a description. Used only for pricing-denied recipients.
function scrubMoney(text) {
  return String(text || "")
    .replace(/(?:USD\s*)?[$€£]\s?\d[\d,]*(?:\.\d{1,2})?/gi, "[hidden]")
    .replace(/\b\d[\d,]*(?:\.\d{2})?\s?(?:dollars|usd)\b/gi, "[hidden]");
}

// Render a tenant custom message (may be rich text / plain) as a paragraph,
// avoiding a duplicate greeting when the note already opens with one.
function customNoteBlock(rawNote, { sanitize = false } = {}) {
  const note = sanitize ? serverSanitizeHtml(rawNote || "") : (rawNote || "");
  if (!note.trim()) return { noteHtml: "", startsWithGreeting: false };
  const startsWithGreeting = /^\s*(<[^>]+>\s*)*(hi|hello|hey|dear)\b/i.test(note);
  const noteHtml = `<div style="margin:0 0 20px;font-family:${FONT_STACK};color:${COLORS.body};font-size:16px;line-height:1.6;white-space:pre-wrap">${note}</div>`;
  return { noteHtml, startsWithGreeting };
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING CONFIRMATION  (sent after deposit paid)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingConfirmation({ booking, tenant }) {
  const { clientName, clientEmail, address, fullAddress, shootDate, shootTime, preferredTime,
          totalPrice, depositAmount, id, bookingId } = booking;
  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "your property";
  const ref = shortBookingRef(id || bookingId);
  const date = shootDate ? fmtDate(shootDate) : "To be confirmed";
  const timeStr = fmtTime12(shootTime || preferredTime);
  const remaining = Math.max(0, Number(totalPrice || 0) - Number(depositAmount || 0));

  const vars = { clientName: clientName || "there", address: displayAddr, date };
  const tpl = tenant.emailTemplates?.bookingReceived || {};
  const emailSubject = tpl.subject ? applyPlaceholders(tpl.subject, vars) : `Booking received — ${displayAddr}`;
  const { noteHtml } = customNoteBlock(tpl.body ? applyPlaceholders(tpl.body, vars) : "");

  const bookingUrl = `${APP_URL}/${tenant.slug}/book/confirmation?ref=${encodeURIComponent(ref)}`;

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: emailSubject,
    html: emailWrapper(`
      ${heading("We've received your booking")}
      <p style="margin:0 0 18px">${statusPill("Awaiting approval", "warn")}${ref ? `<span style="font-family:${FONT_STACK};color:${COLORS.faint};font-size:13px;margin-left:10px">Booking #${escHtml(ref)}</span>` : ""}</p>
      ${noteHtml || paragraph(`Hi ${escHtml(firstName(clientName))}, your shoot request is under review. We'll confirm within 24 hours.`)}
      ${appointmentCard({ address: displayAddr, date, time: timeStr, color: brand.primary })}
      ${sectionLabel("Payment")}
      ${detailTable([
        { label: "Deposit paid", value: fmtMoney(depositAmount), color: brand.primary, strong: true },
        { label: "Remaining balance", value: remaining > 0 ? `${fmtMoney(remaining)} (due at delivery)` : "Paid in full" },
      ])}
      ${ref ? primaryButton({ href: bookingUrl, label: "View booking", color: brand.primary }) : ""}
      ${paragraph(`Questions? Contact ${contactTarget(brand)}.`, { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING APPROVED  (admin confirms shoot)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingApproved({ booking, tenant }) {
  const { clientName, clientEmail, address, fullAddress, shootDate, shootTime, preferredTime } = booking;
  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "your property";
  const date = shootDate ? fmtDate(shootDate) : "TBD";
  const timeStr = fmtTime12(shootTime || preferredTime);

  const vars = { clientName: clientName || "there", address: displayAddr, date };
  const tpl = tenant.emailTemplates?.bookingApproved || {};
  const emailSubject = tpl.subject ? applyPlaceholders(tpl.subject, vars) : `Shoot confirmed — ${displayAddr}`;
  const { noteHtml } = customNoteBlock(tpl.body ? applyPlaceholders(tpl.body, vars) : "");

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: emailSubject,
    html: emailWrapper(`
      ${heading("Your shoot is confirmed")}
      <p style="margin:0 0 18px">${statusPill("Confirmed", "success")}</p>
      ${noteHtml || paragraph("You're all set — here are your shoot details:")}
      ${appointmentCard({ address: displayAddr, date, time: timeStr, color: brand.primary })}
      ${paragraph("We'll send your media gallery link within 48 hours of the shoot. Your remaining balance will be due at that time.", { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// SCHEDULE APPROVAL NOTIFICATIONS
// ─────────────────────────────────────────────────────────────────────────────
export async function sendScheduleConfirmed({ booking, tenant, shootDate, shootTime }) {
  const { clientName, clientEmail, address, fullAddress } = booking;
  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "your property";
  const line = fmtAppointment(shootDate, shootTime) || "TBD";

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: `Your shoot time is confirmed — ${displayAddr}`,
    html: emailWrapper(`
      ${heading("Your shoot time is confirmed")}
      <p style="margin:0 0 18px">${statusPill("Confirmed", "success")}</p>
      ${paragraph(`Hi ${escHtml(firstName(clientName))}, your shoot is confirmed.`)}
      ${appointmentCard({ address: displayAddr, date: line, color: brand.primary })}
      ${paragraph("We'll send a reminder closer to your shoot date. Reach out if you need to make any changes.", { color: COLORS.muted })}
    `, tenant),
  });
}

export async function sendScheduleProposed({ booking, tenant, newDate, newTime }) {
  const { clientName, clientEmail, address, fullAddress } = booking;
  const displayAddr = fullAddress || address || "your property";
  const brand = brandOf(tenant);
  const line = fmtAppointment(newDate, newTime) || "TBD";

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: `Updated shoot time for ${displayAddr}`,
    html: emailWrapper(`
      ${heading("Your shoot has been rescheduled")}
      ${paragraph(`Hi ${escHtml(firstName(clientName))}, ${escHtml(brand.name)} has updated your shoot time.`)}
      ${appointmentCard({ address: displayAddr, date: line, color: brand.primary })}
      ${paragraph(`If this time doesn't work for you, contact ${contactTarget(brand)}.`, { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING RESCHEDULED  (shoot moved to a new date/time — client or photographer)
// Redesigned, theme-primitive version used by both the client reschedule-notice
// route and the booking PATCH photographer-notify path. Time is ALWAYS rendered
// 12-hour via fmtAppointment. Accepts a pre-built .ics so each caller keeps its
// own stable UID / SEQUENCE and attendee/organizer wiring. The late-reschedule
// fee block is CLIENT-ONLY (photographers never see pricing).
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingRescheduled({
  booking, tenant, shootDate, shootTime,
  to, recipientName, audience = "client",
  icsContent, icsMethod = "REQUEST",
  feeAmount = 0, feeWaived = false, remainingBalance = null,
  extraRows = [], initialSchedule = false,
}) {
  if (!to) return;
  const brand = brandOf(tenant);
  const displayAddr = booking.fullAddress || booking.address || "your property";
  const line = fmtAppointment(shootDate, shootTime) || "the new date";
  const isPhotog = audience === "photographer";
  const cardExtra = Array.isArray(extraRows) ? extraRows.filter(Boolean) : [];

  const fee = Number(feeAmount) || 0;
  const feeBlock = (!isPhotog && fee > 0 && !feeWaived)
    ? panel(`
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="font-family:${FONT_STACK};color:#b45309;font-size:14px;font-weight:700">Late-reschedule fee</td>
            <td style="text-align:right;font-family:${FONT_STACK};color:#b45309;font-size:16px;font-weight:700">${escHtml(fmtMoney(fee))}</td>
          </tr>
          <tr><td colspan="2" style="padding-top:4px;font-family:${FONT_STACK};color:#92400e;font-size:12px">This has been added to your balance${remainingBalance != null ? ` — new balance due: ${escHtml(fmtMoney(remainingBalance))}` : ""}.</td></tr>
        </table>
      `, { bg: COLORS.warnBg, border: "#fde68a" })
    : "";

  const body = isPhotog
    ? `
      ${heading(initialSchedule ? "Shoot scheduled" : "Shoot rescheduled")}
      <p style="margin:0 0 18px">${statusPill(initialSchedule ? "Scheduled" : "Updated", initialSchedule ? "success" : "warn")}</p>
      ${paragraph(initialSchedule
        ? `Hi ${escHtml(firstName(recipientName))}, a shoot you're assigned to now has a confirmed time.`
        : `Hi ${escHtml(firstName(recipientName))}, a shoot you're assigned to has moved to a new time.`)}
      ${appointmentCard({ address: displayAddr, date: line, color: brand.primary, extra: cardExtra })}
      ${paragraph("Your calendar invite is attached and will stay in sync automatically.", { color: COLORS.muted })}
    `
    : initialSchedule
    ? `
      ${heading("Your shoot is scheduled")}
      <p style="margin:0 0 18px">${statusPill("Scheduled", "success")}</p>
      ${paragraph(`Hi ${escHtml(firstName(recipientName))}, ${escHtml(brand.name)} has scheduled your shoot. Here are the details.`)}
      ${appointmentCard({ address: displayAddr, date: line, color: brand.primary, extra: cardExtra })}
      ${feeBlock}
      ${paragraph("The attached calendar invite will add the shoot to your calendar automatically.", { color: COLORS.muted })}
    `
    : `
      ${heading("Your shoot has been rescheduled")}
      <p style="margin:0 0 18px">${statusPill("New time", "warn")}</p>
      ${paragraph(`Hi ${escHtml(firstName(recipientName))}, ${escHtml(brand.name)} has moved your shoot to a new time.`)}
      ${appointmentCard({ address: displayAddr, date: line, color: brand.primary, extra: cardExtra })}
      ${feeBlock}
      ${paragraph("The attached calendar invite will update the event on your calendar automatically.", { color: COLORS.muted })}
    `;

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to,
    subject: isPhotog
      ? (initialSchedule ? `Shoot scheduled — ${displayAddr}` : `Rescheduled: shoot at ${displayAddr}`)
      : (initialSchedule ? `Your shoot is scheduled — ${displayAddr}` : `Rescheduled: your shoot at ${displayAddr}`),
    html: emailWrapper(body, tenant),
    ...(icsContent ? {
      attachments: [{
        filename: "shoot.ics",
        content: Buffer.from(icsContent).toString("base64"),
        contentType: `text/calendar; method=${icsMethod}; name="shoot.ics"`,
      }],
    } : {}),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING UPDATED  (client-facing "your booking details changed" notice)
// Redesigned, theme-primitive version. Time is ALWAYS 12-hour via fmtAppointment.
// Sent per-recipient (primary client + any additional agents) by the PATCH route.
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingUpdated({ booking, tenant, to, recipientName, shootDate, shootTime }) {
  if (!to) return;
  const brand = brandOf(tenant);
  const displayAddr = booking.fullAddress || booking.address || "your property";
  const line = fmtAppointment(shootDate, shootTime);

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to,
    subject: `Your booking was updated — ${displayAddr}`,
    html: emailWrapper(`
      ${heading("Your booking was updated")}
      <p style="margin:0 0 18px">${statusPill("Updated", "neutral")}</p>
      ${paragraph(`Hi ${escHtml(firstName(recipientName))}, your booking details for ${escHtml(displayAddr)} have been updated.`)}
      ${appointmentCard({ address: displayAddr, date: line || "To be confirmed", color: brand.primary })}
      ${paragraph(`Questions? Contact ${contactTarget(brand)}.`, { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING CANCELLED / POSTPONED  (client + photographer notice)
// Redesigned, theme-primitive version used by the PATCH cancel/postpone path.
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingCancelled({ booking, tenant, to, recipientName, postponed = false }) {
  if (!to) return;
  const brand = brandOf(tenant);
  const displayAddr = booking.fullAddress || booking.address || "your property";
  const headline = postponed ? "Your shoot has been postponed" : "Your shoot has been cancelled";
  const msg = postponed
    ? `The shoot at ${escHtml(displayAddr)} has been postponed — we'll reach out to reschedule.`
    : `We've cancelled the shoot at ${escHtml(displayAddr)}.`;

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to,
    subject: `${postponed ? "Postponed" : "Cancelled"} — ${displayAddr}`,
    html: emailWrapper(`
      ${heading(headline)}
      <p style="margin:0 0 18px">${statusPill(postponed ? "Postponed" : "Cancelled", "warn")}</p>
      ${paragraph(`Hi ${escHtml(firstName(recipientName))},`)}
      ${paragraph(msg)}
      ${paragraph(`Questions? Contact ${contactTarget(brand)}.`, { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// GALLERY DELIVERY  (premium delivery experience — spec 11-point hierarchy)
// ─────────────────────────────────────────────────────────────────────────────
// coverImageUrl MUST be an authorized, publicly servable cover (the delivery
// route passes the listing's authorized cover). Protected/original media is
// NEVER embedded. deliverables = [{ label, count }] optional; portalUrl /
// reviewUrl optional secondary links.
export async function sendGalleryDelivery({
  booking, galleryToken, tenant, subject, note, to, cc,
  websiteUrl, tourUrl, coverImageUrl, deliverables, portalUrl,
}) {
  const { clientName, clientEmail, address, fullAddress, remainingBalance } = booking;
  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "your property";
  const galleryUrl = `${APP_URL}/${tenant.slug}/gallery/${galleryToken}`;
  const hasBalance = Number(remainingBalance || 0) > 0;

  const vars = {
    clientName: clientName || "there",
    address: displayAddr,
    websiteUrl: websiteUrl || "",
    tourUrl: tourUrl || "",
  };
  const deliveryTpl = tenant.emailTemplates?.galleryDelivery || tenant.emailTemplate || null;
  const emailSubject = subject
    || (deliveryTpl?.subject ? applyPlaceholders(deliveryTpl.subject, vars) : null)
    || `Your media is ready — ${displayAddr}`;

  const rawNote = note || (deliveryTpl?.body ? applyPlaceholders(deliveryTpl.body, vars) : "");
  const { noteHtml, startsWithGreeting } = customNoteBlock(rawNote, { sanitize: true });
  const greetingHtml = startsWithGreeting ? "" : paragraph(`Hi ${escHtml(firstName(clientName))},`);

  // 2. Large AUTHORIZED cover image (hero). Never embed protected originals.
  const heroHtml = coverImageUrl
    ? `<img src="${escHtml(coverImageUrl)}" alt="${escHtml(displayAddr)}" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0" />`
    : "";

  // 8. Deliverable counts.
  const countRows = (Array.isArray(deliverables) ? deliverables : [])
    .filter((d) => d && d.label && Number(d.count) > 0)
    .map((d) => ({ label: d.label, value: String(d.count) }));

  // 10. Secondary links (portal + property website + tour).
  // NOTE: the review ask is no longer an inline button here. When
  // requestReviewsAfterDelivery is enabled, a dedicated review-request email is
  // scheduled for ~1 day after delivery (see lib/reviewRequests.js +
  // sendReviewRequest), so clients aren't asked twice in the same message.
  const secondary = [
    portalUrl ? { label: "Client portal", url: portalUrl } : null,
    websiteUrl ? { label: "Property website", url: websiteUrl } : null,
    tourUrl ? { label: "3D tour", url: tourUrl } : null,
  ].filter(Boolean);
  const secondaryHtml = secondary.length
    ? detailTable(secondary.map((s) => ({
        label: s.label,
        value: `<a href="${escHtml(s.url)}" style="color:${brand.primary};text-decoration:none;font-weight:600">Open →</a>`,
        html: true,
      })))
    : "";

  // Recipients.
  const cleanTo = (to || []).filter(Boolean);
  const toAddresses = cleanTo.length > 0 ? cleanTo : [clientEmail].filter(Boolean);
  const ccAddresses = (cc && cc.filter(Boolean).length > 0) ? cc.filter(Boolean) : undefined;
  if (toAddresses.length === 0) throw new Error("No recipient email address available for gallery delivery.");

  // Subtle informational balance note (NO checkout button). Payment and preview
  // both happen inside the gallery — the single primary button opens it normally.
  // When paid in full there is no balance section at all.
  const balanceBlock = hasBalance
    ? panel(
        `${paragraph(`<strong style="color:${COLORS.ink}">Remaining balance of ${escHtml(fmtMoney(remainingBalance))}</strong>`, { color: COLORS.body })}
         ${paragraph("You can preview your media now. Complete your payment inside the gallery to unlock full-resolution downloads.", { color: COLORS.muted })}`,
        { bg: COLORS.surface, border: COLORS.border }
      )
    : "";

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: toAddresses,
    ...(ccAddresses ? { cc: ccAddresses } : {}),
    subject: emailSubject,
    html: emailWrapper(`
      ${heading("Your media is ready")}
      ${greetingHtml}
      ${noteHtml}
      ${primaryButton({ href: galleryUrl, label: "View Gallery →", color: brand.primary, fullWidth: true })}
      ${balanceBlock}
      ${countRows.length ? `${sectionLabel("In your gallery")}${detailTable(countRows)}` : ""}
      ${secondaryHtml ? `${sectionLabel("Links")}${secondaryHtml}` : ""}
    `, tenant, { heroHtml }),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// REVIEW REQUEST  (sent ~1 day after delivery when the tenant has enabled
// "Request a review after delivery"). Scheduled + sent by the review-requests
// cron via the scheduledReviewRequests queue — NOT inline with delivery.
// ─────────────────────────────────────────────────────────────────────────────
export async function sendReviewRequest({ booking, tenant, to }) {
  const brand = brandOf(tenant);
  const clientName = booking?.clientName;
  const recipients = (Array.isArray(to) ? to : [to])
    .concat(booking?.clientEmail ? [booking.clientEmail] : [])
    .filter(Boolean);
  const uniqueTo = [...new Set(recipients)];
  if (uniqueTo.length === 0) throw new Error("No recipient email for review request.");

  const googleUrl   = tenant.integrations?.googleReviewUrl || "";
  const feedbackUrl = tenant.integrations?.feedbackFormUrl || "";
  if (!googleUrl && !feedbackUrl) throw new Error("No review or feedback URL configured.");

  const bizName   = brand.name && brand.name !== "KyoriaOS" ? brand.name : (tenant.businessName || "our team");
  const ownerName = tenant.ownerName || tenant.branding?.ownerName || "";

  const feedbackLine = feedbackUrl
    ? paragraph(`You're also welcome to share your experience directly with our team through our <a href="${escHtml(feedbackUrl)}" style="color:${brand.primary};text-decoration:none;font-weight:600">quick feedback form</a>.`, { color: COLORS.muted })
    : "";

  // Sign-off — owner name over business name when we have both.
  const signoff = `
    ${paragraph("Warmly,", { color: COLORS.body })}
    <p style="margin:0;font-family:${FONT_STACK};color:${COLORS.ink};font-size:16px;line-height:1.5">
      ${ownerName ? `<strong>${escHtml(ownerName)}</strong><br/>` : ""}${escHtml(bizName)}
    </p>`;

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: uniqueTo,
    subject: "How did we do? We'd love to hear from you!",
    html: emailWrapper(`
      ${heading("How did we do? We'd love to hear from you!")}
      ${paragraph(`Hi ${escHtml(firstName(clientName))},`)}
      ${paragraph(`Thank you for choosing ${escHtml(bizName)}! It was a pleasure working with you, and we hope you love your new media.`)}
      ${paragraph("If you have a moment, we'd be incredibly grateful if you could share your experience on Google. Your review helps other agents discover our work and means so much to our team.")}
      ${googleUrl ? primaryButton({ href: googleUrl, label: "Leave a Google Review →", color: brand.primary, fullWidth: true }) : ""}
      ${feedbackLine}
      ${paragraph("We appreciate your trust in us and look forward to bringing your next listing to life!")}
      ${signoff}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PAYMENT REMINDER
// ─────────────────────────────────────────────────────────────────────────────
export async function sendPaymentReminder({ booking, galleryToken, paymentUrl, tenant }) {
  const { clientName, clientEmail, address, fullAddress, remainingBalance, depositAmount, depositPaid } = booking;
  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "your property";
  const amountDue = depositPaid ? (remainingBalance || 0) : (depositAmount || remainingBalance || 0);

  const vars = { clientName: clientName || "there", address: displayAddr, balance: fmtMoney(amountDue) };
  const tpl = tenant.emailTemplates?.paymentReminder || {};
  const emailSubject = tpl.subject ? applyPlaceholders(tpl.subject, vars) : `Friendly reminder — balance due for ${displayAddr}`;
  const { noteHtml } = customNoteBlock(tpl.body ? applyPlaceholders(tpl.body, vars) : "");

  const url = paymentUrl || (galleryToken ? `${APP_URL}/${tenant.slug}/gallery/${galleryToken}?pay=1` : "");

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: emailSubject,
    html: emailWrapper(`
      ${heading("Payment reminder")}
      ${noteHtml || paragraph(`Hi ${escHtml(firstName(clientName))}, you have an outstanding balance for <strong>${escHtml(displayAddr)}</strong>.`)}
      ${amountBlock({ label: "Balance due", amount: fmtMoney(amountDue), color: brand.primary })}
      ${url ? primaryButton({ href: url, label: "Pay now", color: brand.primary })
            : paragraph("Please contact us to complete your payment.", { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// INVOICE EMAIL  (admin-triggered, works with or without gallery)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendInvoiceEmail({ booking, paymentUrl, tenant }) {
  const {
    clientName, clientEmail, address, fullAddress, totalPrice,
    depositAmount, remainingBalance, depositPaid, paidInFull, balancePaid,
    shootDate, preferredDate, shootTime, preferredTime,
    packageName, serviceNames, addonNames,
    propertyType, squareFootage, notes, promoCode, promoDiscount,
    id, bookingId,
  } = booking;
  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "Property";
  const ref = shortBookingRef(id || bookingId);
  const apptLine = fmtAppointment(shootDate || preferredDate, shootTime || preferredTime);
  const amountDue = paidInFull ? 0 : depositPaid ? (remainingBalance || 0) : (depositAmount || totalPrice || 0);
  const subject = paidInFull ? `Invoice — ${displayAddr} (Paid)` : `Invoice — ${displayAddr}`;

  const statusBlock = (paidInFull || balancePaid)
    ? panel(`<p style="margin:0;font-family:${FONT_STACK};color:${COLORS.success};font-size:15px;font-weight:600">✓ Paid in full — ${escHtml(fmtMoney(totalPrice))}</p>`, { bg: COLORS.successBg, border: "#bbf7d0" })
    : amountBlock({
        label: "Amount due",
        amount: fmtMoney(amountDue),
        color: brand.primary,
        sublabel: depositPaid ? `<span style="color:${COLORS.muted}">Deposit of ${escHtml(fmtMoney(depositAmount))} already paid</span>` : "",
      });

  const lineRows = [
    packageName ? { label: "Package", value: packageName } : null,
    serviceNames?.length ? { label: "Services", value: serviceNames.join(", ") } : null,
    addonNames?.length ? { label: "Add-ons", value: addonNames.join(", ") } : null,
  ].filter(Boolean);

  const summaryRows = [
    { label: "Property", value: displayAddr, strong: true },
    ref ? { label: "Booking reference", value: `#${ref}` } : null,
    apptLine ? { label: "Appointment", value: apptLine } : null,
    propertyType ? { label: "Property type", value: propertyType } : null,
    squareFootage ? { label: "Square footage", value: `${Number(squareFootage).toLocaleString()} sqft` } : null,
    ...lineRows,
    { label: "Total", value: fmtMoney(totalPrice), strong: true },
    (promoCode && promoDiscount) ? { label: `Promo (${promoCode})`, value: `−${fmtMoney(promoDiscount)}`, color: COLORS.success } : null,
    depositAmount ? { label: "Deposit", value: `${depositPaid ? "✓ " : ""}${fmtMoney(depositAmount)}` } : null,
  ].filter(Boolean);

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    to: clientEmail,
    replyTo: tenantReplyTo(tenant),
    subject,
    html: emailWrapper(`
      ${heading("Invoice")}
      ${paragraph(`Hi ${escHtml(firstName(clientName))},`)}
      ${statusBlock}
      ${detailTable(summaryRows)}
      ${notes ? panel(`<p style="margin:0;font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};line-height:1.6">${escHtml(notes)}</p>`) : ""}
      ${paymentUrl && amountDue > 0 ? primaryButton({ href: paymentUrl, label: "Pay now", color: brand.primary }) : ""}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BRANDED PAYMENT RECEIPT  (tenant-branded, our infra, NOT Stripe's)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendPaymentReceipt({ tenant, booking, receipt }) {
  const brand = brandOf(tenant);
  const subject = buildReceiptSubject({
    businessName: brand.name === "KyoriaOS" ? "" : brand.name,
    receiptNumber: receipt?.receiptNumber,
    kind: receipt?.kind,
  });
  const apptLine = fmtAppointment(
    booking?.shootDate || booking?.preferredDate,
    booking?.shootTime || booking?.preferredTime
  );
  const bookingUrl = booking?.galleryToken
    ? `${APP_URL}/${tenant.slug}/gallery/${booking.galleryToken}`
    : "";
  const html = buildReceiptHtml({
    ...receipt,
    businessName: brand.name === "KyoriaOS" ? "" : brand.name,
    primaryColor: brand.primary,
    appointmentLine: apptLine,
    viewBookingUrl: bookingUrl,
    supportEmail: receipt?.supportEmail || brand.email || "",
    supportPhone: receipt?.supportPhone || brand.phone || "",
  });
  const to = receipt?.to || booking?.clientEmail;
  if (!to) throw new Error("sendPaymentReceipt: no recipient email");
  const replyTo = tenantReplyTo(tenant);
  return safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    to,
    ...(replyTo ? { replyTo } : {}),
    subject,
    html: emailWrapper(html, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// SERVICE AGREEMENT EMAIL
// ─────────────────────────────────────────────────────────────────────────────
export async function sendServiceAgreementEmail({ booking, agreementText, tenant, signUrl = null, reminder = false }) {
  const { clientName, clientEmail, fullAddress, address } = booking;
  const displayAddress = fullAddress || address || "your property";
  const brand = brandOf(tenant);

  const intro = reminder
    ? `This is a friendly reminder to review and sign the service agreement for your photography session at <strong>${escHtml(displayAddress)}</strong>.`
    : `Please review and sign the service agreement for your photography session at <strong>${escHtml(displayAddress)}</strong>.`;

  const cta = signUrl
    ? `${primaryButton({ href: signUrl, label: "Review & sign agreement", color: brand.primary })}
       <p style="margin:0 0 22px;font-family:${FONT_STACK};color:${COLORS.faint};font-size:12px;line-height:1.6">Or paste this link into your browser:<br><a href="${escHtml(signUrl)}" style="color:${brand.primary};word-break:break-all">${escHtml(signUrl)}</a></p>`
    : paragraph(`To confirm your acceptance, contact ${contactTarget(brand)}.`, { color: COLORS.muted });

  await safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    to: clientEmail,
    replyTo: tenantReplyTo(tenant),
    subject: `${reminder ? "Reminder: " : ""}Service Agreement — ${displayAddress}`,
    html: emailWrapper(`
      ${heading("Service agreement")}
      ${paragraph(`Hi ${escHtml(firstName(clientName))},`)}
      ${paragraph(intro)}
      ${cta}
      <div style="background:${COLORS.surface};border:1px solid ${COLORS.border};border-radius:12px;padding:18px 22px;margin:0 0 20px;white-space:pre-wrap;font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};line-height:1.7;max-height:400px;overflow-y:auto">${escHtml(agreementText)}</div>
      ${paragraph(`Questions? Contact ${contactTarget(brand)}.`, { color: COLORS.muted })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// DEPOSIT REQUEST EMAIL
// ─────────────────────────────────────────────────────────────────────────────
export async function sendDepositRequestEmail({ booking, depositUrl, tenant, recipients }) {
  const { clientName, clientEmail, fullAddress, address, depositAmount, totalPrice } = booking;
  const displayAddress = fullAddress || address || "Property";
  const amount = depositAmount || Math.round((totalPrice || 0) * 0.5);
  const brand = brandOf(tenant);

  let list = Array.isArray(recipients) && recipients.length
    ? recipients
    : [{ name: clientName, email: clientEmail }, ...(Array.isArray(booking.additionalClients) ? booking.additionalClients : [])];
  const seen = new Set();
  list = list
    .map((r) => ({ name: r?.name || "", email: String(r?.email || "").toLowerCase().trim() }))
    .filter((r) => { if (!r.email || seen.has(r.email)) return false; seen.add(r.email); return true; });

  const bodyHtml = (name) => emailWrapper(`
    ${heading("Deposit request")}
    ${paragraph(`Hi ${escHtml(firstName(name))},`)}
    ${paragraph(`To confirm your booking at <strong>${escHtml(displayAddress)}</strong>, please pay your deposit of <strong>${escHtml(fmtMoney(amount))}</strong> using the button below.`)}
    ${depositUrl ? primaryButton({ href: depositUrl, label: "Pay deposit", color: brand.primary }) : ""}
  `, tenant);

  let sent = 0;
  await Promise.all(
    list.map((r) =>
      safeSend({
        from: tenantFrom(tenant), usageTenantId: tenant?.id,
        to: r.email,
        replyTo: tenantReplyTo(tenant),
        subject: `Deposit Request — ${displayAddress}`,
        html: bodyHtml(r.name),
      })
        .then(() => { sent += 1; })
        .catch((e) => console.error("[sendDepositRequestEmail] send failed to", r.email, ":", e?.message || e))
    )
  );
  return sent;
}

// ─────────────────────────────────────────────────────────────────────────────
// PLATFORM: NEW TENANT WELCOME
// ─────────────────────────────────────────────────────────────────────────────
export async function sendWelcomeEmail({ email, businessName, slug }) {
  const bookingUrl = `${APP_URL}/${slug}/book`;
  const dashUrl = `${APP_URL}/dashboard`;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
  await safeSend({
    from: `KyoriaOS <${fromEmail}>`,
    to: email,
    subject: `Welcome to KyoriaOS, ${businessName}!`,
    html: emailWrapper(`
      ${heading("You're live on KyoriaOS")}
      ${paragraph("Your booking page is ready. Share it with clients and start taking deposits today.")}
      ${primaryButton({ href: bookingUrl, label: "View your booking page", color: "#3486cf" })}
      ${paragraph(`Manage everything at <a href="${dashUrl}" style="color:#3486cf">${dashUrl}</a>`, { color: COLORS.muted })}
    `, { branding: { primaryColor: "#3486cf", accentColor: "#c9a96e" }, businessName: "KyoriaOS" }),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PLAN CHANGE CONFIRMATION
// ─────────────────────────────────────────────────────────────────────────────
export async function sendPlanChangeEmail({ email, businessName, planName, priceText, isUpgrade = true }) {
  const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
  const dashUrl = `${APP_URL}/dashboard/billing`;
  await safeSend({
    from: `KyoriaOS <${fromEmail}>`,
    to: email,
    subject: `Your KyoriaOS plan is now ${planName}`,
    html: emailWrapper(`
      ${heading(`Your plan was ${isUpgrade ? "upgraded" : "changed"} to ${planName}`)}
      ${paragraph(`${escHtml(businessName || "Your account")} is now on the <strong>${escHtml(planName)}</strong> plan${priceText ? ` (${escHtml(priceText)})` : ""}. ${isUpgrade ? "The prorated difference for the rest of this billing period was charged to your card on file." : "Any difference will be reflected on your next invoice."}`)}
      ${primaryButton({ href: dashUrl, label: "View billing", color: "#3486cf" })}
      ${paragraph("If you didn't make this change, contact support right away.", { color: COLORS.muted })}
    `, { branding: { primaryColor: "#3486cf", accentColor: "#c9a96e" }, businessName: "KyoriaOS" }),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR INVITE HELPER
// ─────────────────────────────────────────────────────────────────────────────
export function generateCalendarICS({ summary, description, location, startISO, durationMinutes = 120 }) {
  if (!startISO) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{1,2}):(\d{2})/.exec(startISO);
  if (!m) return null;
  const [, yy, mo, dd, hh, mi] = m.map(Number);
  const startLocal = new Date(yy, mo - 1, dd, hh, mi, 0);
  const endLocal = new Date(startLocal.getTime() + durationMinutes * 60 * 1000);
  const pad2 = (n) => String(n).padStart(2, "0");
  const fmt = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2)}@kyoriaos.com`;
  // DTSTAMP is REQUIRED by RFC 5545 in every VEVENT. Without it Gmail/Google
  // Calendar reject the invite and render "Unable to load event". Stamp in UTC.
  const now = new Date();
  const dtstamp = `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}T${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}Z`;
  const safe = (s) => (s || "").replace(/[,\\;]/g, " ").replace(/\n/g, "\\n");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//KyoriaOS//KyoriaOS//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT", `UID:${uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${fmt(startLocal)}`, `DTEND:${fmt(endLocal)}`,
    `SUMMARY:${safe(summary)}`, `DESCRIPTION:${safe(description)}`, `LOCATION:${safe(location)}`,
    "STATUS:CONFIRMED", "SEQUENCE:0", "BEGIN:VALARM", "TRIGGER:-PT60M", "ACTION:DISPLAY",
    "DESCRIPTION:Upcoming shoot reminder", "END:VALARM", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING CREATED NOTIFICATION  (manual bookings — client + admin + photographer)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingCreatedNotifications({ booking, tenant, adminEmail, canViewPricingFn = canViewPricing }) {
  // Fall back to the tenant's owner address if no explicit admin recipient was
  // passed — otherwise a blank `tenant.email` at the call site silently drops
  // the owner's new-booking notification.
  adminEmail = adminEmail || ownerNotifyEmail(tenant);
  const {
    clientName, clientEmail, clientPhone, address, fullAddress, preferredDate, preferredTime,
    preferredTimeSpecific,
    totalPrice, depositAmount, notes, photographerEmail, photographerName,
    packageName, serviceNames, addonNames, propertyType, squareFootage,
    twilightTime, weatherEnabled, id, bookingId,
  } = booking;

  const brand = brandOf(tenant);
  const displayAddr = fullAddress || address || "Property";
  const ref = shortBookingRef(id || bookingId);
  const shootDate = preferredDate ? fmtDate(preferredDate) : "To be confirmed";
  const duration = tenant.bookingConfig?.availability?.defaultDuration || 120;

  // Resolve a real clock time for the display, the Google-Calendar link, and the
  // .ics. The booking stores a WORD window (preferredTime, e.g. "morning") plus
  // an optional exact clock (preferredTimeSpecific). A word can't drive calendar
  // math — feeding it to the .ics produces an invalid invite ("Unable to load
  // event"). Prefer the exact HH:MM; fall back to preferredTime only if it is
  // itself an HH:MM; otherwise there is no clock time (word-only windows show a
  // friendly label and attach no calendar invite).
  const HHMM = /^\d{1,2}:\d{2}$/;
  const clockTime =
    (typeof preferredTimeSpecific === "string" && HHMM.test(preferredTimeSpecific)) ? preferredTimeSpecific
    : (typeof preferredTime === "string" && HHMM.test(preferredTime)) ? preferredTime
    : null;
  // Human-readable window: exact time if we have one, else the word window
  // capitalized (e.g. "Morning"), else a neutral placeholder.
  const shootTime = clockTime
    ? fmtTime12(clockTime)
    : (typeof preferredTime === "string" && preferredTime.trim())
      ? preferredTime.charAt(0).toUpperCase() + preferredTime.slice(1)
      : "Time to be confirmed";

  // Google Calendar link — only when we have an exact clock time.
  let googleCalLink = "";
  if (preferredDate && clockTime) {
    const [h, mm] = clockTime.split(":").map(Number);
    const startDt = new Date(preferredDate + "T12:00:00");
    startDt.setHours(h, mm, 0, 0);
    const endDt = new Date(startDt.getTime() + duration * 60000);
    const fmt = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z/, "Z");
    const calText = encodeURIComponent(`Photo Shoot - ${displayAddr}`);
    const calDates = `${fmt(startDt)}/${fmt(endDt)}`;
    const calLoc = encodeURIComponent(displayAddr);
    googleCalLink = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${calText}&dates=${calDates}&location=${calLoc}`;
  }

  // Calendar invites never carry financial data — a .ics is an attachment that
  // can reach any recipient (and admins are CC'd the same file). Keep price out
  // of the shared appointment invite entirely.
  let icsContent = null;
  if (preferredDate && clockTime) {
    icsContent = generateCalendarICS({
      summary: `Photo Shoot - ${displayAddr}`,
      description: `Photographer: ${brand.name}\nClient: ${clientName}`,
      location: displayAddr,
      startISO: `${preferredDate}T${clockTime}:00`,
      durationMinutes: duration,
    });
  }
  const calAttachment = icsContent
    ? [{ filename: "shoot-appointment.ics", content: Buffer.from(icsContent).toString("base64"), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }]
    : [];

  // Per-recipient pricing visibility, resolved server-side at send time.
  // Clients always see their own figures; internal recipients are gated.
  const [adminPricing, photographerPricing] = await Promise.all([
    adminEmail ? canViewPricingFn(tenant, adminEmail) : Promise.resolve(false),
    photographerEmail ? canViewPricingFn(tenant, photographerEmail) : Promise.resolve(false),
  ]);

  const totalRow = { label: "Total", value: fmtMoney(totalPrice), color: brand.primary, strong: true };
  const refRow = ref ? { label: "Booking reference", value: `#${ref}` } : null;
  const whenTime = `${shootTime}${twilightTime ? ` · Twilight: ${fmtTime12(twilightTime)}` : ""}`;

  // A booking only has a CONFIRMED appointment time when an exact clock time was
  // captured. A date with only a window ("morning") — or no date — is still a
  // request: the studio confirms the exact slot. Reflect that honestly so a
  // tentative request is never presented as a locked appointment, and never
  // invent a time.
  const timeConfirmed = !!(preferredDate && clockTime);

  const gcalBtn = googleCalLink ? `<p style="margin:0 0 8px">${outlineButton({ href: googleCalLink, label: "📅 Add to Google Calendar", color: brand.primary })}</p>` : "";
  const sends = [];
  const replyTo = tenantReplyTo(tenant);

  // 1 — Client confirmation
  sends.push(safeSend({
    from: tenantFrom(tenant), usageTenantId: tenant?.id,
    ...(replyTo ? { replyTo } : {}),
    to: clientEmail,
    subject: timeConfirmed ? `Shoot confirmed — ${displayAddr}` : `Booking received — ${displayAddr}`,
    html: emailWrapper(`
      ${heading(timeConfirmed ? "Your shoot is booked" : "We've received your booking")}
      <p style="margin:0 0 18px">${timeConfirmed ? statusPill("Confirmed", "success") : statusPill("Request received", "warn")}</p>
      ${paragraph(timeConfirmed
        ? `Hi ${escHtml(firstName(clientName))} — your photography session has been scheduled.`
        : `Hi ${escHtml(firstName(clientName))} — thanks for your booking. We have your request and will confirm the exact shoot time with you shortly.`)}
      ${appointmentCard({ address: displayAddr, date: shootDate, time: whenTime, color: brand.primary, extra: refRow ? [refRow] : [] })}
      ${sectionLabel("Summary")}
      ${detailTable([packageName ? { label: "Package", value: packageName } : null, totalRow].filter(Boolean))}
      ${gcalBtn}
      ${notes ? panel(`<p style="margin:0;font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};font-style:italic">"${escHtml(notes)}"</p>`) : ""}
    `, tenant),
    ...(calAttachment.length ? { attachments: calAttachment } : {}),
  }));

  // 2 — Admin notification
  if (adminEmail) {
    sends.push(safeSend({
      from: tenantFrom(tenant), usageTenantId: tenant?.id,
      to: adminEmail,
      subject: `New booking — ${displayAddr}`,
      html: emailWrapper(`
        ${heading("New booking created", { size: 22 })}
        ${paragraph(`<strong>${escHtml(clientName)}</strong> · ${escHtml(clientEmail)}${clientPhone ? ` · ${escHtml(clientPhone)}` : ""}`)}
        ${appointmentCard({ address: displayAddr, date: shootDate, time: whenTime, color: brand.primary, extra: refRow ? [refRow] : [] })}
        ${adminPricing ? amountBlock({ label: "Total", amount: fmtMoney(totalPrice), color: brand.primary }) : ""}
        ${notes ? panel(`<p style="margin:0;font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};font-style:italic">"${escHtml(adminPricing ? notes : scrubMoney(notes))}"</p>`) : ""}
      `, { branding: tenant.branding, businessName: brand.name }),
      ...(calAttachment.length ? { attachments: calAttachment } : {}),
    }));
  }

  // 3 — Photographer notification (full shoot details)
  if (photographerEmail) {
    const photoICS = icsContent
      ? generateCalendarICS({
          summary: displayAddr,
          description: buildPhotographerDescription({ clientName, clientEmail, clientPhone, address: displayAddr, totalPrice, packageName, serviceNames, addonNames, propertyType, squareFootage, notes, twilightTime, showPricing: photographerPricing }),
          location: displayAddr,
          startISO: preferredDate && clockTime ? `${preferredDate}T${clockTime}:00` : null,
          durationMinutes: duration,
        })
      : null;

    // Service/add-on/package NAMES are job details the photographer needs;
    // only PRICES are gated. When pricing is denied, drop the Total row and
    // redact any price typed into the client notes.
    const directionsHtml = `<a href="${escHtml(directionsUrl(displayAddr))}" style="color:${brand.primary};font-weight:600;text-decoration:none">Get directions →</a>`;
    const cardExtra = [
      refRow,
      propertyType ? { label: "Property type", value: `${propertyType}${squareFootage ? ` · ${Number(squareFootage).toLocaleString()} sqft` : ""}` } : null,
      { label: "Directions", value: directionsHtml, html: true },
    ].filter(Boolean);

    const jobRows = [
      packageName ? { label: "Package", value: packageName } : null,
      serviceNames?.length ? { label: "Services", value: serviceNames.join(", ") } : null,
      addonNames?.length ? { label: "Add-ons", value: addonNames.join(", ") } : null,
      photographerPricing ? totalRow : null,
      (weatherEnabled && preferredDate) ? { label: "Weather", value: `<a href="https://forecast.weather.gov/MapClick.php?CityName=${encodeURIComponent(displayAddr)}" style="color:${brand.primary};font-weight:600;text-decoration:none">Check forecast →</a>`, html: true } : null,
    ].filter(Boolean);

    // Authorized client contact — clickable phone + email so the photographer
    // can reach the client directly from the notification.
    const telHref = clientPhone ? String(clientPhone).replace(/[^\d+]/g, "") : "";
    const contactRows = [
      { label: "Name", value: clientName },
      clientPhone ? { label: "Phone", value: `<a href="tel:${escHtml(telHref)}" style="color:${brand.primary};font-weight:600;text-decoration:none">${escHtml(clientPhone)}</a>`, html: true } : null,
      clientEmail ? { label: "Email", value: `<a href="mailto:${escHtml(clientEmail)}" style="color:${brand.primary};font-weight:600;text-decoration:none">${escHtml(clientEmail)}</a>`, html: true } : null,
    ].filter(Boolean);

    const photogNotes = photographerPricing ? notes : scrubMoney(notes);

    sends.push(safeSend({
      from: tenantFrom(tenant), usageTenantId: tenant?.id,
      to: photographerEmail,
      subject: `Shoot assigned — ${displayAddr}`,
      html: emailWrapper(`
        ${heading("You've been assigned a shoot", { size: 22 })}
        ${paragraph(`Hi ${escHtml(firstName(photographerName))},`)}
        ${appointmentCard({ address: displayAddr, date: shootDate, time: whenTime, color: brand.primary, extra: cardExtra })}
        ${sectionLabel("Shoot details")}
        ${detailTable(jobRows)}
        ${sectionLabel("Client")}
        ${detailTable(contactRows)}
        ${photogNotes ? panel(`<p style="margin:0;font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};font-style:italic">"${escHtml(photogNotes)}"</p>`) : ""}
        ${gcalBtn}
      `, tenant),
      ...(photoICS ? { attachments: [{ filename: "shoot-assignment.ics", content: Buffer.from(photoICS).toString("base64"), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }] } : {}),
    }));
  }

  const results = await Promise.allSettled(sends);
  const labels = ["client", "admin", "photographer"];
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.error(`[email] sendBookingCreatedNotifications - ${labels[i] || `send[${i}]`} failed:`, r.reason?.message || r.reason);
    }
  });
}

function buildPhotographerDescription({ clientName, clientEmail, clientPhone, address, totalPrice, packageName, serviceNames, addonNames, propertyType, squareFootage, notes, twilightTime, showPricing = false }) {
  const noteText = showPricing ? notes : scrubMoney(notes);
  const lines = [
    `Client: ${clientName}`,
    clientPhone ? `Phone: ${clientPhone}` : null,
    `Email: ${clientEmail}`,
    `Property: ${address}`,
    propertyType ? `Type: ${propertyType}${squareFootage ? ` · ${squareFootage} sqft` : ""}` : null,
    packageName ? `Package: ${packageName}` : null,
    serviceNames?.length ? `Services: ${serviceNames.join(", ")}` : null,
    addonNames?.length ? `Add-ons: ${addonNames.join(", ")}` : null,
    twilightTime ? `Twilight shoot: ${twilightTime}` : null,
    showPricing ? `Total: ${fmtMoney(totalPrice)}` : null,
    noteText ? `Notes: ${noteText}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// PHOTOGRAPHER ASSIGNMENT — sent when a photographer is assigned/changed on an
// existing booking (dashboard reassign, listing "Assign", etc.). Uses the same
// redesigned theme + pricing gating as the booking-created photographer email,
// so the look is identical and restricted photographers never see money.
// The timezone-correct .ics is built by the caller (property-anchored) and
// passed in as `icsAttachment`; access/gate/lockbox details live in `notes`.
// ─────────────────────────────────────────────────────────────────────────────
export async function sendPhotographerAssignment({
  booking, tenant, photographerEmail, photographerName,
  shootDate, shootTime, shootUrl, icsAttachment = null,
  canViewPricingFn = canViewPricing,
}) {
  if (!photographerEmail) return;
  const brand = brandOf(tenant);
  const {
    clientName, clientEmail, clientPhone, address, fullAddress,
    totalPrice, notes, packageName, serviceNames, addonNames,
    propertyType, squareFootage, twilightTime, weatherEnabled, id, bookingId,
    preferredDate,
  } = booking;

  const displayAddr = fullAddress || address || "Property";
  const ref = shortBookingRef(id || bookingId);
  // When the shoot date isn't confirmed yet, fall back to the date the client
  // requested (clearly labelled) rather than a bare "To be confirmed".
  const confirmedDate = shootDate ? String(shootDate).split("T")[0] : null;
  const requestedDate = !confirmedDate && preferredDate ? String(preferredDate).split("T")[0] : null;
  const dateLabel = confirmedDate
    ? fmtDate(confirmedDate)
    : requestedDate ? `${fmtDate(requestedDate)} (requested — not yet confirmed)` : "To be confirmed";
  const timeLabel = shootTime ? fmtTime12(shootTime) : "Time to be confirmed";
  const whenTime = `${timeLabel}${twilightTime ? ` · Twilight: ${fmtTime12(twilightTime)}` : ""}`;

  // Prices are gated per-recipient; NAMES of services are job details and stay.
  const photographerPricing = await canViewPricingFn(tenant, photographerEmail);

  const directionsHtml = `<a href="${escHtml(directionsUrl(displayAddr))}" style="color:${brand.primary};font-weight:600;text-decoration:none">Get directions →</a>`;
  const refRow = ref ? { label: "Booking reference", value: `#${ref}` } : null;
  const cardExtra = [
    refRow,
    propertyType ? { label: "Property type", value: `${propertyType}${squareFootage ? ` · ${Number(squareFootage).toLocaleString()} sqft` : ""}` } : null,
    { label: "Directions", value: directionsHtml, html: true },
  ].filter(Boolean);

  // Only show a Total when there's a real amount AND this recipient may see
  // pricing. Never substitute $0.00 for missing/ungated financial data.
  const totalNum = Number(totalPrice);
  const hasTotal = Number.isFinite(totalNum) && totalNum > 0;
  const totalRow = (photographerPricing && hasTotal)
    ? { label: "Total", value: fmtMoney(totalNum), color: brand.primary, strong: true }
    : null;
  const jobRows = [
    packageName ? { label: "Package", value: packageName } : null,
    serviceNames?.length ? { label: "Services", value: serviceNames.join(", ") } : null,
    addonNames?.length ? { label: "Add-ons", value: addonNames.join(", ") } : null,
    totalRow,
    (weatherEnabled && shootDate) ? { label: "Weather", value: `<a href="https://forecast.weather.gov/MapClick.php?CityName=${encodeURIComponent(displayAddr)}" style="color:${brand.primary};font-weight:600;text-decoration:none">Check forecast →</a>`, html: true } : null,
  ].filter(Boolean);

  const telHref = clientPhone ? String(clientPhone).replace(/[^\d+]/g, "") : "";
  const contactRows = [
    clientName ? { label: "Name", value: clientName } : null,
    clientPhone ? { label: "Phone", value: `<a href="tel:${escHtml(telHref)}" style="color:${brand.primary};font-weight:600;text-decoration:none">${escHtml(clientPhone)}</a>`, html: true } : null,
    clientEmail ? { label: "Email", value: `<a href="mailto:${escHtml(clientEmail)}" style="color:${brand.primary};font-weight:600;text-decoration:none">${escHtml(clientEmail)}</a>`, html: true } : null,
  ].filter(Boolean);

  // Access notes carry the gate code / lockbox / entry instructions the
  // photographer needs on arrival — kept, with only money redacted if gated.
  const photogNotes = photographerPricing ? notes : scrubMoney(notes);

  // Dynamic custom question answers (every tenant's own questions) — shown as
  // job details; money is redacted for recipients who can't see pricing.
  const customRows = Array.isArray(booking.customAnswers)
    ? booking.customAnswers.map((qa) => ({
        label: qa.label,
        value: photographerPricing ? qa.value : scrubMoney(qa.value),
      }))
    : [];

  const viewBtn = shootUrl
    ? primaryButton({ href: shootUrl, label: "View shoot details →", color: brand.primary, fullWidth: true })
    : "";

  const replyTo = tenantReplyTo(tenant);
  try {
    await safeSend({
      from: tenantFrom(tenant), usageTenantId: tenant?.id,
      ...(replyTo ? { replyTo } : {}),
      to: photographerEmail,
      subject: `Shoot assigned — ${displayAddr}`,
      html: emailWrapper(`
        ${heading("You've been assigned a shoot", { size: 22 })}
        ${paragraph(`Hi ${escHtml(firstName(photographerName))}, here's everything you'll need for this shoot.`)}
        ${appointmentCard({ address: displayAddr, date: dateLabel, time: whenTime, color: brand.primary, extra: cardExtra })}
        ${sectionLabel("Shoot details")}
        ${detailTable(jobRows)}
        ${sectionLabel("Client")}
        ${detailTable(contactRows)}
        ${customRows.length ? `${sectionLabel("Property & intake details")}${detailTable(customRows)}` : ""}
        ${photogNotes ? `${sectionLabel("Access & notes")}${panel(`<p style="margin:0;font-family:${FONT_STACK};font-size:13px;color:${COLORS.muted};font-style:italic">"${escHtml(photogNotes)}"</p>`)}` : ""}
        ${viewBtn}
        ${icsAttachment ? `<p style="margin:14px 0 0;font-family:${FONT_STACK};font-size:12px;color:${COLORS.faint}">The attached calendar invite will add this shoot to your calendar.</p>` : ""}
      `, tenant),
      ...(icsAttachment ? { attachments: [icsAttachment] } : {}),
    });
  } catch (e) {
    console.error("[email] sendPhotographerAssignment failed:", e?.message || e);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GALLERY DELIVERY STATUS — notifies the photographer (tenant)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendGalleryDeliveryStatusEmail({ tenant, booking, success, errorMessage }) {
  if (!tenant?.email) return;
  const from = `KyoriaOS <${process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com"}>`;
  const address = booking?.fullAddress || booking?.address || "the property";
  const client = booking?.clientName || "the client";

  await safeSend({
    from,
    to: tenant.email,
    subject: success ? `Gallery delivered — ${address}` : `Gallery delivery failed — ${address}`,
    html: emailWrapper(success ? `
      ${heading("Gallery delivered", { size: 22 })}
      ${paragraph(`Your gallery for <strong>${escHtml(address)}</strong> was successfully sent to <strong>${escHtml(client)}</strong>.`)}
      ${paragraph(`Sent ${new Date().toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" })}`, { color: COLORS.muted })}
    ` : `
      ${heading("Gallery delivery failed", { size: 22 })}
      ${paragraph(`We could not deliver the gallery for <strong>${escHtml(address)}</strong>.${errorMessage ? `<br><span style="color:${COLORS.danger};font-size:13px">${escHtml(errorMessage)}</span>` : ""}`)}
      ${paragraph("Please log in and retry the delivery from the gallery editor.")}
      ${primaryButton({ href: `${APP_URL}/dashboard/listings`, label: "Go to listings", color: "#3486cf" })}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────
function tenantFrom(tenant) {
  const name = tenant.branding?.businessName || tenant.businessName || "Your Photographer";
  const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
  return `${name} <${fromEmail}>`;
}

function tenantReplyTo(tenant) {
  return tenant.branding?.email || tenant.ownerEmail || undefined;
}

// The address the account owner should be notified at for a new booking.
// Older tenant docs store the owner address under different keys, so check all
// of them — a missing `tenant.email` must not silently suppress the owner's
// new-booking notification.
export function ownerNotifyEmail(tenant) {
  if (!tenant) return null;
  return (
    tenant.email ||
    tenant.ownerEmail ||
    tenant.branding?.email ||
    tenant.notificationEmail ||
    tenant.contactEmail ||
    null
  );
}
