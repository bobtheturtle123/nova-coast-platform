import { Resend } from "resend";

import { getAppUrl } from "@/lib/appUrl";
import { trackPlatformUsage } from "@/lib/usageTracking";
const APP_URL = getAppUrl();

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.warn("[email] RESEND_API_KEY not set - email skipped"); return; }
  // Always send multipart — add a text/plain part when the caller only gave HTML.
  const withText = (!payload.text && payload.html)
    ? { ...payload, text: htmlToPlainText(payload.html) }
    : payload;
  // Stamp a unique X-Entity-Ref-ID on every message. Two identical emails (same
  // from/to/subject/body — e.g. re-sending the same gallery delivery to the same
  // recipient) were being collapsed: the Resend SDK's fetch carries no cache
  // directive, so a repeat send returned the FIRST message's id and no new mail
  // ever went out ("Sent OK" logged, nothing delivered). A per-send unique header
  // makes each payload distinct so every send is a real, separate email.
  const uniqueRef = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const finalPayload = {
    ...withText,
    headers: { ...(withText.headers || {}), "X-Entity-Ref-ID": uniqueRef },
  };
  const { data, error } = await new Resend(key).emails.send(finalPayload);
  if (error) {
    console.error("[email] Resend rejected send - from:", payload.from, "| to:", payload.to, "| error:", JSON.stringify(error));
    throw new Error(`Email delivery failed: ${error.message || JSON.stringify(error)}`);
  }
  console.log("[email] Sent OK - id:", data?.id, "| to:", payload.to);
  trackPlatformUsage("emailsSent");
  return data;
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING CONFIRMATION  (sent after deposit paid)
// ─────────────────────────────────────────────────────────────────────────────
function applyPlaceholders(str, vars) {
  // Escape variable values to prevent HTML injection before substituting into template HTML
  const safeVars = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, escHtml(v)]));
  // [[...{{var}}...]] blocks are hidden entirely when any var inside is empty/missing
  const withConditionals = (str || "").replace(/\[\[([^\]]*?)\]\]/gs, (_, inner) => {
    const allFilled = [...inner.matchAll(/\{\{(\w+)\}\}/g)].every(([, k]) => safeVars[k]);
    return allFilled ? inner.replace(/\{\{(\w+)\}\}/g, (_, k) => safeVars[k] ?? "") : "";
  });
  return withConditionals.replace(/\{\{(\w+)\}\}/g, (_, k) => safeVars[k] ?? "");
}

export async function sendBookingConfirmation({ booking, tenant }) {
  const { clientName, clientEmail, address, shootDate, totalPrice, depositAmount } = booking;
  const from = tenantFrom(tenant);

  const date = shootDate
    ? new Date(shootDate).toLocaleDateString("en-US", {
        weekday: "long", month: "long", day: "numeric", year: "numeric",
      })
    : "To be confirmed";

  const vars = { clientName: clientName || "there", address: address || "", date };
  const tpl  = tenant.emailTemplates?.bookingReceived || {};
  const emailSubject = tpl.subject
    ? applyPlaceholders(tpl.subject, vars)
    : `Booking received - ${address}`;
  const customNote = tpl.body
    ? `<div style="color:#555;margin:0 0 20px;line-height:1.6;white-space:pre-wrap">${applyPlaceholders(tpl.body, vars)}</div>`
    : "";

  await safeSend({
    from,
    to: clientEmail,
    subject: emailSubject,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${tenant.branding?.primaryColor || "#3486cf"};font-size:24px;margin:0 0 8px">
        We've received your booking.
      </h2>
      ${customNote || `<p style="color:#555;margin:0 0 24px">Your shoot request is under review. We'll confirm within 24 hours.</p>`}
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">
        <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Property</td>
            <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${address}</td></tr>
        <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Requested Date</td>
            <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${date}</td></tr>
        <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Deposit Paid</td>
            <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500;color:${tenant.branding?.primaryColor || "#3486cf"}">$${depositAmount}</td></tr>
        <tr><td style="padding:10px 0;color:#888;font-size:13px">Remaining Balance</td>
            <td style="padding:10px 0;font-weight:500">$${totalPrice - depositAmount} (due at delivery)</td></tr>
      </table>
      <p style="color:#888;font-size:13px;margin:0">
        Questions? Reply to this email or contact ${tenant.businessName}.
      </p>
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING APPROVED  (admin confirms shoot)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingApproved({ booking, tenant }) {
  const { clientName, clientEmail, address, shootDate } = booking;
  const from = tenantFrom(tenant);

  const date = shootDate
    ? new Date(shootDate).toLocaleDateString("en-US", {
        weekday: "long", month: "long", day: "numeric",
      })
    : "TBD";

  const vars = { clientName: clientName || "there", address: address || "", date };
  const tpl  = tenant.emailTemplates?.bookingApproved || {};
  const emailSubject = tpl.subject
    ? applyPlaceholders(tpl.subject, vars)
    : `Shoot confirmed - ${address}`;
  const customNote = tpl.body
    ? `<div style="color:#555;margin:0 0 20px;line-height:1.6;white-space:pre-wrap">${applyPlaceholders(tpl.body, vars)}</div>`
    : "";

  await safeSend({
    from,
    to: clientEmail,
    subject: emailSubject,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${tenant.branding?.primaryColor || "#3486cf"};font-size:24px;margin:0 0 8px">
        Your shoot is confirmed.
      </h2>
      ${customNote || `<p style="color:#555;margin:0 0 24px">We'll see you on <strong>${date}</strong> at ${address}.</p>`}
      <p style="color:#888;font-size:13px">
        We'll send your media gallery link within 48 hours of the shoot.
        Your remaining balance will be due at that time.
      </p>
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// SCHEDULE APPROVAL NOTIFICATIONS
// ─────────────────────────────────────────────────────────────────────────────
export async function sendScheduleConfirmed({ booking, tenant, shootDate, shootTime }) {
  const { clientName, clientEmail, address } = booking;
  const from = tenantFrom(tenant);

  const dateStr = shootDate
    ? new Date(shootDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : "TBD";
  const timeStr = shootTime ? formatTime12Email(shootTime) : "";

  await safeSend({
    from,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: `Your shoot time is confirmed - ${address}`,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${tenant.branding?.primaryColor || "#3486cf"};font-size:24px;margin:0 0 8px">
        Your shoot time is confirmed.
      </h2>
      <p style="color:#555;margin:0 0 20px;line-height:1.6">
        Hi ${clientName || "there"}, your shoot at <strong>${address}</strong> has been confirmed for
        <strong>${dateStr}${timeStr ? ` at ${timeStr}` : ""}</strong>.
      </p>
      <p style="color:#888;font-size:13px">
        We'll send a reminder closer to your shoot date. Reach out if you need to make any changes.
      </p>
    `, tenant),
  });
}

export async function sendScheduleProposed({ booking, tenant, newDate, newTime }) {
  const { clientName, clientEmail, address } = booking;
  const from = tenantFrom(tenant);

  const dateStr = newDate
    ? new Date(newDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : "TBD";
  const timeStr = newTime ? formatTime12Email(newTime) : "";
  const businessName = tenant.branding?.businessName || tenant.businessName || "Your photographer";

  await safeSend({
    from,
    replyTo: tenantReplyTo(tenant),
    to: clientEmail,
    subject: `Updated shoot time for ${address}`,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${tenant.branding?.primaryColor || "#3486cf"};font-size:24px;margin:0 0 8px">
        Your shoot has been rescheduled.
      </h2>
      <p style="color:#555;margin:0 0 20px;line-height:1.6">
        Hi ${clientName || "there"}, ${businessName} has updated your shoot time for <strong>${address}</strong>.
      </p>
      <p style="color:#555;margin:0 0 20px;line-height:1.6">
        Your new shoot time is <strong>${dateStr}${timeStr ? ` at ${timeStr}` : ""}</strong>.
      </p>
      <p style="color:#888;font-size:13px">
        If this time doesn't work for you, please reply to this email or contact us directly.
      </p>
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// GALLERY DELIVERY
// ─────────────────────────────────────────────────────────────────────────────
export async function sendGalleryDelivery({ booking, galleryToken, tenant, subject, note, to, cc, websiteUrl, tourUrl }) {
  const { clientName, clientEmail, address, remainingBalance } = booking;
  const from = tenantFrom(tenant);
  const galleryUrl = `${APP_URL}/${tenant.slug}/gallery/${galleryToken}`;

  const vars = {
    clientName: clientName || "there",
    address:    address || "",
    websiteUrl: websiteUrl || "",
    tourUrl:    tourUrl || "",
  };
  // emailTemplates.galleryDelivery is the correct key (plural, scoped to delivery)
  const deliveryTpl = tenant.emailTemplates?.galleryDelivery || tenant.emailTemplate || null;
  const emailSubject = subject
    || (deliveryTpl?.subject ? applyPlaceholders(deliveryTpl.subject, vars) : null)
    || `Your media is ready - ${address}`;

  // note may be HTML from rich text editor; fall back to tenant template body
  const rawNote = note || (deliveryTpl?.body
    ? applyPlaceholders(deliveryTpl.body, vars)
    : "");
  const resolvedNote = serverSanitizeHtml(rawNote);
  const noteHtml = resolvedNote
    ? `<div style="color:#374151;font-size:15px;margin:0 0 20px;line-height:1.6;white-space:pre-wrap">${resolvedNote}</div>`
    : "";
  // Avoid a duplicate greeting: the saved delivery template usually already
  // starts with "Hi {{clientName}},". Only add our own greeting line when the
  // note doesn't already open with one.
  const noteStartsWithGreeting = /^\s*(<[^>]+>\s*)*(hi|hello|hey)\b/i.test(resolvedNote || "");
  const greetingHtml = noteStartsWithGreeting
    ? ""
    : `<p style="color:#374151;font-size:15px;margin:0 0 16px">Hi ${clientName || "there"},</p>`;

  const brandColor = tenant?.branding?.primaryColor || "#3486cf";
  const agentLoginUrl = `${APP_URL}/${tenant.slug}/agent/login`;

  // Extra links block - only include rows that have a value
  const extraLinks = [
    websiteUrl ? `<tr><td style="padding:8px 0;border-bottom:1px solid #f0f0f0;color:#4b5563;font-size:13px">Property Website</td><td style="padding:8px 0;border-bottom:1px solid #f0f0f0"><a href="${websiteUrl}" style="color:${brandColor}">${websiteUrl}</a></td></tr>` : "",
    tourUrl    ? `<tr><td style="padding:8px 0;color:#4b5563;font-size:13px">3D Tour</td><td style="padding:8px 0"><a href="${tourUrl}" style="color:${brandColor}">${tourUrl}</a></td></tr>` : "",
  ].filter(Boolean).join("");
  const extraLinksHtml = extraLinks
    ? `<table style="width:100%;border-collapse:collapse;margin:20px 0 0">${extraLinks}</table>`
    : "";

  // Recipients: use provided to/cc or fall back to booking client email.
  // Filter out empty/falsy addresses so we never hand Resend a blank recipient
  // (which could otherwise "succeed" without actually sending anything).
  const cleanTo = (to || []).filter(Boolean);
  const toAddresses = cleanTo.length > 0 ? cleanTo : [clientEmail].filter(Boolean);
  const ccAddresses = (cc && cc.filter(Boolean).length > 0) ? cc.filter(Boolean) : undefined;
  if (toAddresses.length === 0) {
    throw new Error("No recipient email address available for gallery delivery.");
  }

  await safeSend({
    from,
    to: toAddresses,
    ...(ccAddresses ? { cc: ccAddresses } : {}),
    subject: emailSubject,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${brandColor};font-size:24px;margin:0 0 12px">
        Your media is ready.
      </h2>
      ${greetingHtml}
      ${noteHtml}
      <p style="color:#374151;font-size:15px;margin:0 0 28px">
        Your media for <strong>${address}</strong> is ready to view and download.
      </p>
      <a href="${galleryUrl}"
         style="display:inline-block;background:${brandColor};color:#fff;
                font-family:sans-serif;font-size:15px;font-weight:600;
                padding:14px 32px;border-radius:6px;text-decoration:none;margin-bottom:28px">
        View Gallery →
      </a>
      ${extraLinksHtml}
      ${remainingBalance > 0 ? `<p style="color:#4b5563;font-size:14px;margin:20px 0 0">
        Remaining balance: <strong>$${remainingBalance}</strong> - pay from the gallery to unlock full downloads.
      </p>` : `<p style="color:#16a34a;font-size:14px;font-weight:600;margin:20px 0 0">
        ✓ Fully paid - all downloads unlocked.
      </p>`}
      <div style="margin:28px 0 0;padding:18px 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px">
        <p style="color:#374151;font-size:14px;font-weight:600;margin:0 0 4px">Are you the agent on this listing?</p>
        <p style="color:#4b5563;font-size:13px;line-height:1.6;margin:0 0 12px">
          Log in to your account to view your listings, download media, request revisions, and manage your property websites.
        </p>
        <a href="${agentLoginUrl}"
           style="display:inline-block;background:#fff;border:1px solid ${brandColor};color:${brandColor};
                  font-family:sans-serif;font-size:14px;font-weight:600;
                  padding:10px 22px;border-radius:6px;text-decoration:none">
          Log in to your account →
        </a>
      </div>
      ${(tenant.integrations?.requestReviewsAfterDelivery && tenant.integrations?.googleReviewUrl) ? `
        <div style="margin:32px 0 0;padding:20px;background:#f9f9f7;border-radius:8px;text-align:center">
          <p style="color:#444;font-size:14px;margin:0 0 12px">Enjoyed working with us? A quick Google review means a lot.</p>
          <a href="${tenant.integrations.googleReviewUrl}" style="display:inline-block;background:#fff;border:1px solid #ddd;color:#444;font-family:sans-serif;font-size:14px;font-weight:600;padding:10px 22px;border-radius:6px;text-decoration:none">★ Leave a Review</a>
        </div>` : ""}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PAYMENT REMINDER
// ─────────────────────────────────────────────────────────────────────────────
export async function sendPaymentReminder({ booking, galleryToken, paymentUrl, tenant }) {
  const { clientName, clientEmail, address, remainingBalance, depositAmount, depositPaid } = booking;
  const from    = tenantFrom(tenant);
  const primary = tenant.branding?.primaryColor || "#3486cf";
  const accent  = tenant.branding?.accentColor  || "#c9a96e";

  const amountDue = depositPaid ? (remainingBalance || 0) : (depositAmount || remainingBalance || 0);
  const vars = { clientName: clientName || "there", address: address || "", balance: amountDue };
  const tpl  = tenant.emailTemplates?.paymentReminder || {};
  const emailSubject = tpl.subject
    ? applyPlaceholders(tpl.subject, vars)
    : `Friendly reminder - balance due for ${address}`;
  const customNote = tpl.body
    ? `<div style="color:#555;margin:0 0 20px;line-height:1.6;white-space:pre-wrap">${applyPlaceholders(tpl.body, vars)}</div>`
    : `<p style="color:#555;margin:0 0 24px">You have an outstanding balance of <strong>$${amountDue}</strong> for ${address}.</p>`;

  const ctaButton = paymentUrl
    ? `<a href="${paymentUrl}"
         style="display:inline-block;background:${accent};color:${primary};
                font-family:sans-serif;font-size:15px;font-weight:600;
                padding:14px 32px;border-radius:2px;text-decoration:none">
        Pay Now →
       </a>`
    : galleryToken
    ? `<a href="${APP_URL}/${tenant.slug}/gallery/${galleryToken}"
         style="display:inline-block;background:${accent};color:${primary};
                font-family:sans-serif;font-size:15px;font-weight:600;
                padding:14px 32px;border-radius:2px;text-decoration:none">
        Pay &amp; Download
       </a>`
    : `<p style="color:#888;font-size:13px">Please contact us to complete your payment.</p>`;

  await safeSend({
    from,
    to: clientEmail,
    subject: emailSubject,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${primary};font-size:24px;margin:0 0 8px">
        Payment reminder
      </h2>
      ${customNote}
      ${ctaButton}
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
  } = booking;
  const from         = tenantFrom(tenant);
  const displayAddr  = fullAddress || address || "Property";
  const shootDateStr = shootDate || preferredDate;
  const shootTimeStr = shootTime || preferredTime;

  const amountDue = paidInFull ? 0 : depositPaid ? (remainingBalance || 0) : (depositAmount || totalPrice || 0);
  const subject = paidInFull
    ? `Invoice - ${displayAddr} (Paid)`
    : `Invoice - ${displayAddr}`;

  const statusLine = paidInFull || balancePaid
    ? `<p style="color:#16a34a;font-weight:600;margin:0 0 24px">✓ Paid in full - $${(totalPrice || 0).toLocaleString()}</p>`
    : depositPaid
    ? `<p style="color:#555;margin:0 0 8px">Deposit paid: <strong>$${(depositAmount || 0).toLocaleString()}</strong></p>
       <p style="color:#d97706;margin:0 0 24px">Balance remaining: <strong>$${(remainingBalance || 0).toLocaleString()}</strong></p>`
    : `<p style="color:#555;margin:0 0 24px">Amount due: <strong>$${(amountDue || 0).toLocaleString()}</strong></p>`;

  // Build service rows
  const serviceRows = [
    packageName  && `<tr><td style="padding:6px 0;color:#888;font-size:13px">Package</td><td style="padding:6px 0;text-align:right">${escHtml(packageName)}</td></tr>`,
    serviceNames?.length && `<tr><td style="padding:6px 0;color:#888;font-size:13px">Services</td><td style="padding:6px 0;text-align:right">${escHtml(serviceNames.join(", "))}</td></tr>`,
    addonNames?.length && `<tr><td style="padding:6px 0;color:#888;font-size:13px">Add-ons</td><td style="padding:6px 0;text-align:right">${escHtml(addonNames.join(", "))}</td></tr>`,
  ].filter(Boolean).join("");

  await safeSend({
    from,
    to: clientEmail,
    replyTo: tenantReplyTo(tenant),
    subject,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${tenant.branding?.primaryColor || "#3486cf"};font-size:24px;margin:0 0 8px">
        Invoice - ${escHtml(displayAddr)}
      </h2>
      <p style="color:#555;margin:0 0 16px">Hi ${escHtml(clientName || "there")},</p>
      ${statusLine}
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px;font-size:14px">
        <tr><td style="padding:6px 0;color:#888">Property</td><td style="padding:6px 0;text-align:right;font-weight:600">${escHtml(displayAddr)}</td></tr>
        ${shootDateStr ? `<tr><td style="padding:6px 0;color:#888">Appointment</td><td style="padding:6px 0;text-align:right">${escHtml(new Date(shootDateStr + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}${shootTimeStr ? ` &middot; ${escHtml(String(shootTimeStr))}` : ""}</td></tr>` : ""}
        ${propertyType ? `<tr><td style="padding:6px 0;color:#888">Property type</td><td style="padding:6px 0;text-align:right;text-transform:capitalize">${escHtml(propertyType)}</td></tr>` : ""}
        ${squareFootage ? `<tr><td style="padding:6px 0;color:#888">Square footage</td><td style="padding:6px 0;text-align:right">${Number(squareFootage).toLocaleString()} sqft</td></tr>` : ""}
        ${serviceRows}
        <tr style="border-top:1px solid #eee">
          <td style="padding:8px 0;color:#888">Total</td>
          <td style="padding:8px 0;text-align:right">$${(totalPrice || 0).toLocaleString()}</td>
        </tr>
        ${promoCode && promoDiscount ? `<tr><td style="padding:6px 0;color:#16a34a">Promo (${escHtml(promoCode)})</td><td style="padding:6px 0;text-align:right;color:#16a34a">–$${(promoDiscount || 0).toLocaleString()}</td></tr>` : ""}
        ${depositAmount ? `<tr><td style="padding:6px 0;color:#888">Deposit</td><td style="padding:6px 0;text-align:right">${depositPaid ? "✓ " : ""}$${(depositAmount || 0).toLocaleString()}</td></tr>` : ""}
        ${!paidInFull && !balancePaid && amountDue > 0 ? `<tr style="border-top:2px solid #eee"><td style="padding:8px 0;font-weight:700">Amount due</td><td style="padding:8px 0;text-align:right;font-weight:700;color:#d97706">$${amountDue.toLocaleString()}</td></tr>` : ""}
      </table>
      ${notes ? `<p style="font-size:13px;color:#555;background:#f9f9f7;border-left:3px solid #e5e7eb;padding:10px 14px;margin:0 0 24px;border-radius:2px">${escHtml(notes)}</p>` : ""}
      ${paymentUrl && amountDue > 0 ? `
      <a href="${paymentUrl}"
         style="display:inline-block;background:${tenant.branding?.accentColor || "#c9a96e"};color:${tenant.branding?.primaryColor || "#3486cf"};
                font-family:sans-serif;font-size:15px;font-weight:600;
                padding:14px 32px;border-radius:2px;text-decoration:none">
        Pay Now →
      </a>` : ""}
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// SERVICE AGREEMENT EMAIL  (sent on manual booking when "Email agreement to client" is checked)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendServiceAgreementEmail({ booking, agreementText, tenant, signUrl = null, reminder = false }) {
  const { clientName, clientEmail, fullAddress, address } = booking;
  const displayAddress = fullAddress || address || "your property";
  const from = tenantFrom(tenant);
  const primary = tenant.branding?.primaryColor || "#3486cf";

  const intro = reminder
    ? `This is a friendly reminder to review and sign the service agreement for your photography session at <strong>${escHtml(displayAddress)}</strong>.`
    : `Please review and sign the service agreement for your photography session at <strong>${escHtml(displayAddress)}</strong>.`;

  // With a signing link we present a prominent "Review & Sign" button that captures
  // the signature on-page and stamps the booking. Without one (legacy fallback) we
  // keep the original reply-to-confirm behavior so nothing breaks if a caller hasn't
  // supplied a link.
  const cta = signUrl
    ? `<div style="margin:0 0 22px">
         <a href="${signUrl}" style="display:inline-block;background:${primary};color:#ffffff;text-decoration:none;
            font-family:sans-serif;font-size:15px;font-weight:600;padding:13px 30px;border-radius:8px">
           Review &amp; Sign Agreement
         </a>
       </div>
       <p style="color:#999;font-size:12px;margin:0 0 22px;line-height:1.6">
         Or paste this link into your browser:<br>
         <a href="${signUrl}" style="color:${primary};word-break:break-all">${signUrl}</a>
       </p>`
    : `<p style="color:#555;margin:0 0 22px">Reply to this email with "I agree" to confirm your acceptance.</p>`;

  await safeSend({
    from,
    to: clientEmail,
    replyTo: tenantReplyTo(tenant),
    subject: `${reminder ? "Reminder: " : ""}Service Agreement - ${displayAddress}`,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${primary};font-size:24px;margin:0 0 8px">
        Service Agreement
      </h2>
      <p style="color:#555;margin:0 0 16px">Hi ${escHtml(clientName || "there")},</p>
      <p style="color:#555;margin:0 0 20px">${intro}</p>
      ${cta}
      <div style="background:#f9f9f7;border:1px solid #eee;border-radius:4px;padding:20px 24px;margin:0 0 24px;
                  white-space:pre-wrap;font-size:13px;color:#555;line-height:1.7;max-height:400px;overflow-y:auto">
        ${escHtml(agreementText)}
      </div>
      <p style="color:#888;font-size:13px;margin:0">
        Questions? Reply to this email or contact us directly.
      </p>
    `, tenant),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// DEPOSIT REQUEST EMAIL (manual booking - sent when admin clicks "Send Deposit Request")
// ─────────────────────────────────────────────────────────────────────────────
// By default the deposit request goes to EVERY agent on the booking (primary +
// any additional agents), each as a separate, personalized email so no one sees
// another agent's address. Pass `recipients` (array of { name, email }) to send
// to a specific subset — e.g. one chosen agent. Returns the number of emails sent.
export async function sendDepositRequestEmail({ booking, depositUrl, tenant, recipients }) {
  const { clientName, clientEmail, fullAddress, address, depositAmount, totalPrice } = booking;
  const displayAddress = fullAddress || address || "Property";
  const amount = depositAmount || Math.round((totalPrice || 0) * 0.5);
  const from = tenantFrom(tenant);

  // Default recipient list: the primary client plus every additional agent.
  let list = Array.isArray(recipients) && recipients.length
    ? recipients
    : [
        { name: clientName, email: clientEmail },
        ...(Array.isArray(booking.additionalClients) ? booking.additionalClients : []),
      ];
  // Normalize + de-dupe by lowercased email (primary first).
  const seen = new Set();
  list = list
    .map((r) => ({ name: r?.name || "", email: String(r?.email || "").toLowerCase().trim() }))
    .filter((r) => {
      if (!r.email || seen.has(r.email)) return false;
      seen.add(r.email);
      return true;
    });

  const bodyHtml = (name) => emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${tenant.branding?.primaryColor || "#3486cf"};font-size:24px;margin:0 0 8px">
        Deposit Request
      </h2>
      <p style="color:#555;margin:0 0 16px">Hi ${escHtml(name || "there")},</p>
      <p style="color:#555;margin:0 0 24px">
        To confirm your booking at <strong>${escHtml(displayAddress)}</strong>, please pay your deposit of
        <strong>$${(amount || 0).toLocaleString()}</strong> using the link below.
      </p>
      ${depositUrl ? `
      <a href="${depositUrl}"
         style="display:inline-block;background:${tenant.branding?.accentColor || "#c9a96e"};color:${tenant.branding?.primaryColor || "#3486cf"};
                font-family:sans-serif;font-size:15px;font-weight:600;
                padding:14px 32px;border-radius:2px;text-decoration:none;margin-bottom:24px">
        Pay Deposit →
      </a>
` : ""}
    `, tenant);

  let sent = 0;
  await Promise.all(
    list.map((r) =>
      safeSend({
        from,
        to: r.email,
        replyTo: tenantReplyTo(tenant),
        subject: `Deposit Request - ${displayAddress}`,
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
  const dashUrl    = `${APP_URL}/dashboard`;

  const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
  await safeSend({
    from: `KyoriaOS <${fromEmail}>`,
    to: email,
    subject: `Welcome to KyoriaOS, ${businessName}!`,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:#3486cf;font-size:24px;margin:0 0 8px">
        You're live on KyoriaOS.
      </h2>
      <p style="color:#555;margin:0 0 24px">
        Your booking page is ready. Share it with clients and start taking deposits today.
      </p>
      <a href="${bookingUrl}"
         style="display:inline-block;background:#3486cf;color:#fff;
                font-family:sans-serif;font-size:15px;font-weight:600;
                padding:14px 32px;border-radius:2px;text-decoration:none;margin-bottom:24px">
        View Your Booking Page
      </a>
      <p style="color:#888;font-size:13px">
        Manage everything at <a href="${dashUrl}" style="color:#3486cf">${dashUrl}</a>
      </p>
    `, { branding: { primaryColor: "#3486cf", accentColor: "#c9a96e" }, businessName: "KyoriaOS" }),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PLAN CHANGE CONFIRMATION (sent when a tenant upgrades/downgrades)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendPlanChangeEmail({ email, businessName, planName, priceText, isUpgrade = true }) {
  const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
  const dashUrl   = `${APP_URL}/dashboard/billing`;
  await safeSend({
    from: `KyoriaOS <${fromEmail}>`,
    to: email,
    subject: `Your KyoriaOS plan is now ${planName}`,
    html: emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:#3486cf;font-size:24px;margin:0 0 8px">
        Your plan was ${isUpgrade ? "upgraded" : "changed"} to ${escHtml(planName)}.
      </h2>
      <p style="color:#555;margin:0 0 16px">
        ${escHtml(businessName || "Your account")} is now on the <strong>${escHtml(planName)}</strong> plan${priceText ? ` (${escHtml(priceText)})` : ""}.
        ${isUpgrade ? "The prorated difference for the rest of this billing period was charged to your card on file." : "Any difference will be reflected on your next invoice."}
      </p>
      <a href="${dashUrl}"
         style="display:inline-block;background:#3486cf;color:#fff;font-family:sans-serif;font-size:15px;font-weight:600;padding:14px 32px;border-radius:2px;text-decoration:none;margin-bottom:16px">
        View Billing
      </a>
      <p style="color:#888;font-size:13px">If you didn't make this change, contact support right away.</p>
    `, { branding: { primaryColor: "#3486cf", accentColor: "#c9a96e" }, businessName: "KyoriaOS" }),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR INVITE HELPER
// ─────────────────────────────────────────────────────────────────────────────
export function generateCalendarICS({ summary, description, location, startISO, durationMinutes = 120, uid: uidArg = null }) {
  if (!startISO) return null;
  // Parse the naive wall-clock components directly. Do NOT route through
  // new Date(startISO).toISOString() — that reinterprets the shoot's local time
  // as UTC and stamps a "Z", so the client's calendar shifts it by their offset
  // (e.g. Thu 10am showing as Wed). Emit FLOATING local time (no Z) so it shows
  // at the exact wall-clock time of the shoot, matching lib/ics.js.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{1,2}):(\d{2})/.exec(startISO);
  if (!m) return null;
  const [, yy, mo, dd, hh, mi] = m.map(Number);
  const startLocal = new Date(yy, mo - 1, dd, hh, mi, 0);
  const endLocal   = new Date(startLocal.getTime() + durationMinutes * 60 * 1000);
  const pad2 = (n) => String(n).padStart(2, "0");
  // Reads the SAME local frame it was built in, so components round-trip to the
  // original wall-clock time regardless of the server timezone.
  const fmt = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;

  // Stable UID (keyed to the booking + event type) lets a later reschedule
  // email UPDATE the event in place instead of creating a duplicate. Falls back
  // to a random UID for ad-hoc events with no stable key.
  const uid = uidArg || `${Date.now()}-${Math.random().toString(36).slice(2)}@kyoriaos.com`;
  const safe = (s) => (s || "").replace(/[,\\;]/g, " ").replace(/\n/g, "\\n");

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//KyoriaOS//KyoriaOS//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTART:${fmt(startLocal)}`,
    `DTEND:${fmt(endLocal)}`,
    `SUMMARY:${safe(summary)}`,
    `DESCRIPTION:${safe(description)}`,
    `LOCATION:${safe(location)}`,
    "STATUS:CONFIRMED",
    "SEQUENCE:0",
    "BEGIN:VALARM",
    "TRIGGER:-PT60M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Upcoming shoot reminder",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING CREATED NOTIFICATION  (manual bookings - to admin + client + photographer)
// ─────────────────────────────────────────────────────────────────────────────
export async function sendBookingCreatedNotifications({ booking, tenant, adminEmail }) {
  const {
    id: bookingId, clientName, clientEmail, clientPhone, address, fullAddress, unit,
    preferredDate, preferredTime,
    totalPrice, depositAmount, notes, photographerEmail, photographerName,
    packageName, serviceNames, addonNames, propertyType, squareFootage,
    twilightTime, weatherEnabled,
  } = booking;

  // Calendar LOCATION / directions must carry the COMPLETE address (incl. the
  // unit/apt/suite). fullAddress is built with the unit at booking time; fall
  // back to the street line only for legacy records that predate it.
  const locAddress = fullAddress || (unit ? `${address}, ${unit}` : address);

  const primary = tenant.branding?.primaryColor || "#3486cf";
  const accent  = tenant.branding?.accentColor  || "#c9a96e";
  const biz     = tenant.branding?.businessName || tenant.businessName || "Your Photographer";

  const shootDate = preferredDate
    ? new Date(preferredDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : "To be confirmed";
  const shootTime = preferredTime
    ? formatTime12Email(preferredTime)
    : "Time to be confirmed";
  const duration = tenant.bookingConfig?.availability?.defaultDuration || 120;

  // A shoot can produce TWO calendar events: the daytime appointment and a
  // physical twilight appointment (when a twilight shoot is part of the order).
  // A twilight-only booking has just the twilight event. Each event gets its
  // own stable UID (booking id + type) so a reschedule updates it in place.
  // Times are emitted as FLOATING local wall-clock (no "Z") so neither the
  // Google-template link nor the .ics shifts the shoot by the viewer's offset.
  const isTwilightOnly = !!twilightTime && (!preferredTime || preferredTime === twilightTime);
  const daytimeTime    = isTwilightOnly ? null : preferredTime;

  const buildGoogleLink = (timeStr) => {
    if (!preferredDate || !timeStr) return "";
    const m = /^(\d{1,2}):(\d{2})/.exec(timeStr);
    if (!m) return "";
    const [, hh, mi] = m.map(Number);
    const startLocal = new Date(preferredDate + "T12:00:00");
    startLocal.setHours(hh, mi, 0, 0);
    const endLocal = new Date(startLocal.getTime() + duration * 60000);
    const pad2 = (n) => String(n).padStart(2, "0");
    // Floating local wall-clock (no Z) — Google interprets it in the viewer's
    // own calendar timezone, matching the shoot's local time.
    const fmt = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;
    const calText  = encodeURIComponent(`Photo Shoot - ${locAddress}`);
    const calDates = `${fmt(startLocal)}/${fmt(endLocal)}`;
    const calLoc   = encodeURIComponent(locAddress);
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${calText}&dates=${calDates}&location=${calLoc}`;
  };

  const buildIcs = (timeStr, label, kind) => {
    if (!preferredDate || !timeStr) return null;
    const note = kind === "twilight" ? " (twilight — arrival calculated from local sunset)" : "";
    return generateCalendarICS({
      summary:     `Photo Shoot${label} - ${locAddress}`,
      description: `Photographer: ${biz}\nClient: ${clientName}\nTotal: $${totalPrice || 0}${note}`,
      location:    locAddress,
      startISO:    `${preferredDate}T${timeStr}:00`,
      durationMinutes: duration,
      uid: bookingId ? `${bookingId}-${kind}@kyoriaos.com` : null,
    });
  };

  // Primary "Add to Google Calendar" link (daytime if present, else twilight).
  const googleCalLink        = buildGoogleLink(daytimeTime || twilightTime);
  const googleCalLinkTwilight = (!isTwilightOnly && twilightTime) ? buildGoogleLink(twilightTime) : "";

  const daytimeIcs  = buildIcs(daytimeTime, "", "daytime");
  const twilightIcs = twilightTime ? buildIcs(twilightTime, " (Twilight)", "twilight") : null;
  const calAttachment = [
    daytimeIcs  ? { filename: "shoot-appointment.ics",         content: Buffer.from(daytimeIcs).toString("base64") }  : null,
    (twilightTime && twilightIcs) ? { filename: "twilight-appointment.ics", content: Buffer.from(twilightIcs).toString("base64") } : null,
  ].filter(Boolean);

  const detailsTable = `
    <table style="width:100%;border-collapse:collapse;margin-bottom:24px">
      <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px;width:40%">Property</td>
          <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${locAddress}</td></tr>
      <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Date</td>
          <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${shootDate}</td></tr>
      <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Time</td>
          <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${isTwilightOnly ? `Twilight: ${formatTime12Email(twilightTime)}` : `${shootTime}${twilightTime ? ` · Twilight: ${formatTime12Email(twilightTime)}` : ""}`}</td></tr>
      <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Total</td>
          <td style="padding:10px 0;font-weight:600;color:${primary}">$${(totalPrice || 0).toLocaleString()}</td></tr>
    </table>
  `;

  const sends = [];

  const replyTo = tenantReplyTo(tenant);

  // 1 - Client confirmation
  sends.push(safeSend({
    from:    tenantFrom(tenant),
    ...(replyTo ? { reply_to: replyTo } : {}),
    to:      clientEmail,
    subject: `Shoot confirmed - ${address}`,
    html:    emailWrapper(`
      <h2 style="font-family:Georgia,serif;color:${primary};font-size:24px;margin:0 0 8px">Your shoot is booked.</h2>
      <p style="color:#555;margin:0 0 24px">Hi ${clientName || "there"} - your photography session has been scheduled.</p>
      ${detailsTable}
      ${googleCalLink ? `<a href="${googleCalLink}" target="_blank" style="display:inline-block;margin:0 8px 20px 0;font-size:13px;color:${primary};text-decoration:none;border:1px solid #ddd;border-radius:4px;padding:8px 16px;">📅 Add ${googleCalLinkTwilight ? "daytime shoot" : "to Google Calendar"}</a>` : ""}
      ${googleCalLinkTwilight ? `<a href="${googleCalLinkTwilight}" target="_blank" style="display:inline-block;margin:0 0 20px 0;font-size:13px;color:${primary};text-decoration:none;border:1px solid #ddd;border-radius:4px;padding:8px 16px;">📅 Add twilight shoot</a>` : ""}
      ${notes ? `<p style="color:#888;font-size:13px;font-style:italic;margin:0">"${notes}"</p>` : ""}
    `, tenant),
    ...(calAttachment.length ? { attachments: calAttachment } : {}),
  }));

  // 2 - Admin notification
  if (adminEmail) {
    sends.push(safeSend({
      from:    tenantFrom(tenant),
      to:      adminEmail,
      subject: `New booking - ${address}`,
      html:    emailWrapper(`
        <h2 style="font-family:Georgia,serif;color:${primary};font-size:22px;margin:0 0 8px">New booking created.</h2>
        <p style="color:#555;margin:0 0 4px"><strong>${clientName}</strong> · ${clientEmail}${clientPhone ? ` · ${clientPhone}` : ""}</p>
        ${notes ? `<p style="color:#888;font-size:13px;margin:0 0 16px;font-style:italic">"${notes}"</p>` : ""}
        ${detailsTable}
      `, { branding: tenant.branding, businessName: biz }),
      ...(calAttachment.length ? { attachments: calAttachment } : {}),
    }));
  }

  // 3 - Photographer notification (full shoot details)
  if (photographerEmail) {
    // Rich description for the photographer's event (no sensitive access codes —
    // those stay out of calendar invites). Separate daytime + twilight events,
    // each with a stable UID so a reschedule updates in place.
    const photoDesc = buildPhotographerDescription({ clientName, clientEmail, clientPhone, address: locAddress, totalPrice, packageName, serviceNames, addonNames, propertyType, squareFootage, notes, twilightTime });
    const photoDaytimeIcs = daytimeTime && preferredDate
      ? generateCalendarICS({ summary: locAddress, description: photoDesc, location: locAddress, startISO: `${preferredDate}T${daytimeTime}:00`, durationMinutes: duration, uid: bookingId ? `${bookingId}-daytime@kyoriaos.com` : null })
      : null;
    const photoTwilightIcs = twilightTime && preferredDate
      ? generateCalendarICS({ summary: `${locAddress} (Twilight)`, description: `${photoDesc}\n(Twilight — arrival calculated from local sunset)`, location: locAddress, startISO: `${preferredDate}T${twilightTime}:00`, durationMinutes: duration, uid: bookingId ? `${bookingId}-twilight@kyoriaos.com` : null })
      : null;
    const photoAttachments = [
      photoDaytimeIcs  ? { filename: "shoot-assignment.ics",          content: Buffer.from(photoDaytimeIcs).toString("base64") }  : null,
      photoTwilightIcs ? { filename: "twilight-assignment.ics",        content: Buffer.from(photoTwilightIcs).toString("base64") } : null,
    ].filter(Boolean);

    const weatherRow = weatherEnabled && preferredDate
      ? `<tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Weather</td>
             <td style="padding:10px 0;border-bottom:1px solid #eee;font-size:13px">
               <a href="https://forecast.weather.gov/MapClick.php?CityName=${encodeURIComponent(locAddress)}" style="color:${primary}">Check forecast →</a>
             </td></tr>`
      : "";

    sends.push(safeSend({
      from:    tenantFrom(tenant),
      to:      photographerEmail,
      subject: `Shoot assigned - ${address}`,
      html:    emailWrapper(`
        <h2 style="font-family:Georgia,serif;color:${primary};font-size:22px;margin:0 0 8px">You've been assigned a shoot.</h2>
        <p style="color:#555;margin:0 0 20px">Hi ${photographerName || "there"},</p>
        <table style="width:100%;border-collapse:collapse;margin-bottom:20px">
          <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px;width:40%">Property</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${locAddress}</td></tr>
          ${propertyType ? `<tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Property Type</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${propertyType}${squareFootage ? ` · ${Number(squareFootage).toLocaleString()} sqft` : ""}</td></tr>` : ""}
          <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Date</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${shootDate}</td></tr>
          <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Time</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${isTwilightOnly ? `Twilight: ${formatTime12Email(twilightTime)}` : `${shootTime}${twilightTime ? ` · Twilight: ${formatTime12Email(twilightTime)}` : ""}`}</td></tr>
          ${packageName ? `<tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Package</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${packageName}</td></tr>` : ""}
          ${serviceNames?.length ? `<tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Services</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${serviceNames.join(", ")}</td></tr>` : ""}
          ${addonNames?.length ? `<tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Add-ons</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${addonNames.join(", ")}</td></tr>` : ""}
          <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Client</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:500">${clientName}${clientPhone ? ` · ${clientPhone}` : ""}</td></tr>
          <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Client Email</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee">${clientEmail}</td></tr>
          <tr><td style="padding:10px 0;border-bottom:1px solid #eee;color:#888;font-size:13px">Total</td>
              <td style="padding:10px 0;border-bottom:1px solid #eee;font-weight:600;color:${primary}">$${(totalPrice || 0).toLocaleString()}</td></tr>
          ${weatherRow}
        </table>
        ${notes ? `<div style="background:#f9f9f7;border-left:3px solid ${accent};padding:12px 16px;border-radius:2px;margin-bottom:20px">
          <p style="color:#555;font-size:13px;margin:0;font-style:italic">"${notes}"</p>
        </div>` : ""}
        ${googleCalLink ? `<a href="${googleCalLink}" target="_blank" style="display:inline-block;margin-right:8px;font-size:13px;color:${primary};text-decoration:none;border:1px solid #ddd;border-radius:4px;padding:8px 16px;">📅 Add ${googleCalLinkTwilight ? "daytime shoot" : "to Google Calendar"}</a>` : ""}
        ${googleCalLinkTwilight ? `<a href="${googleCalLinkTwilight}" target="_blank" style="display:inline-block;font-size:13px;color:${primary};text-decoration:none;border:1px solid #ddd;border-radius:4px;padding:8px 16px;">📅 Add twilight shoot</a>` : ""}
      `, tenant),
      ...(photoAttachments.length ? { attachments: photoAttachments } : {}),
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

function buildPhotographerDescription({ clientName, clientEmail, clientPhone, address, totalPrice, packageName, serviceNames, addonNames, propertyType, squareFootage, notes, twilightTime }) {
  const lines = [
    `Client: ${clientName}`,
    clientPhone ? `Phone: ${clientPhone}` : null,
    `Email: ${clientEmail}`,
    `Property: ${address}`,
    propertyType ? `Type: ${propertyType}${squareFootage ? ` · ${squareFootage} sqft` : ""}` : null,
    packageName ? `Package: ${packageName}` : null,
    serviceNames?.length ? `Services: ${serviceNames.join(", ")}` : null,
    addonNames?.length   ? `Add-ons: ${addonNames.join(", ")}`   : null,
    twilightTime ? `Twilight shoot: ${twilightTime}` : null,
    `Total: $${(totalPrice || 0).toLocaleString()}`,
    notes ? `Notes: ${notes}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

function formatTime12Email(t) {
  if (!t || typeof t !== "string") return t || "";
  const [hStr, mStr] = t.split(":");
  let h = parseInt(hStr, 10);
  const m = mStr || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  if (h > 12) h -= 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
// GALLERY DELIVERY STATUS - notifies the photographer (tenant) that a gallery
// was delivered or that delivery failed.
// ─────────────────────────────────────────────────────────────────────────────
export async function sendGalleryDeliveryStatusEmail({ tenant, booking, success, errorMessage }) {
  if (!tenant?.email) return;
  const from    = `KyoriaOS <${process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com"}>`;
  const address = booking?.fullAddress || booking?.address || "the property";
  const client  = booking?.clientName  || "the client";

  await safeSend({
    from,
    to:      tenant.email,
    subject: success
      ? `Gallery delivered - ${address}`
      : `Gallery delivery failed - ${address}`,
    html: emailWrapper(success ? `
      <h2 style="font-family:Georgia,serif;font-size:22px;color:#0F172A;margin:0 0 12px">
        Gallery delivered
      </h2>
      <p style="color:#555;margin:0 0 16px">
        Your gallery for <strong>${escHtml(address)}</strong> was successfully sent to
        <strong>${escHtml(client)}</strong>.
      </p>
      <p style="color:#888;font-size:13px;margin:0">
        Sent ${new Date().toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" })}
      </p>
    ` : `
      <h2 style="font-family:Georgia,serif;font-size:22px;color:#dc2626;margin:0 0 12px">
        Gallery delivery failed
      </h2>
      <p style="color:#555;margin:0 0 16px">
        We could not deliver the gallery for <strong>${escHtml(address)}</strong>.
        ${errorMessage ? `<br><span style="color:#dc2626;font-size:13px">${escHtml(errorMessage)}</span>` : ""}
      </p>
      <p style="color:#555;margin:0 0 20px">
        Please log in and retry the delivery from the gallery editor.
      </p>
      <a href="${APP_URL}/dashboard/listings"
         style="display:inline-block;background:#3486cf;color:#fff;
                font-size:14px;font-weight:600;padding:12px 24px;
                border-radius:4px;text-decoration:none">
        Go to Listings →
      </a>
    `, tenant),
  });
}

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

function emailWrapper(body, tenant = {}) {
  const primary = tenant.branding?.primaryColor || "#3486cf";
  const accent  = tenant.branding?.accentColor  || "#c9a96e";
  const name    = tenant.branding?.businessName || tenant.businessName || "KyoriaOS";

  return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
    <body style="margin:0;padding:0;background:#f5f5f0;font-family:'DM Sans',Helvetica,Arial,sans-serif;color:#1f2937">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr><td align="center" style="padding:40px 16px">
          <table width="560" cellpadding="0" cellspacing="0"
                 style="background:#fff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb">
            <!-- Logo band: its own clean white space, separated from the brand
                 color by a thin accent rule so the logo never sits fused on top
                 of the primary color. -->
            <tr><td style="background:#ffffff;padding:28px 40px 24px;text-align:center;border-bottom:3px solid ${primary}">
              ${tenant.branding?.logoUrl
                ? `<img src="${tenant.branding?.logoUrl}" alt="${name}" style="height:auto;max-height:64px;max-width:260px;width:auto;display:inline-block;object-fit:contain" />`
                : `<span style="color:${primary};font-family:Georgia,serif;font-size:26px;font-weight:400;letter-spacing:0.04em">${name.toUpperCase()}</span>`
              }
            </td></tr>
            <tr><td style="padding:40px;font-size:15px;line-height:1.6;color:#1f2937">${body}</td></tr>
            <tr><td style="padding:24px 40px;border-top:1px solid #eee;
                           font-size:12px;color:#6b7280;text-align:center">
              Powered by <a href="${APP_URL}" style="color:#6b7280">KyoriaOS</a>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </body>
    </html>
  `;
}
