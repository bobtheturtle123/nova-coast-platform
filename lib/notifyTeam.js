import { adminDb } from "@/lib/firebase-admin";
import { getAppUrl } from "@/lib/appUrl";
import { getTenantCatalog, getTenantForm } from "@/lib/tenants";
import { renderBookingNotificationEmail } from "@/lib/bookingNotificationTemplate.mjs";

// ─────────────────────────────────────────────────────────────────────────────
// TENANT "NEW BOOKING" NOTIFICATION EMAIL
// ─────────────────────────────────────────────────────────────────────────────
// Emails every active team member who opted into new-order notifications
// (the notifyOnNewBooking flag) — e.g. a QC manager who wants a heads-up on
// each order. Best-effort and never throws; booking creation must not depend
// on it.
//
// This module does only I/O: it resolves recipients (QC isolation + opt-in),
// loads the tenant's OWN catalog + booking form + assigned photographer, then
// hands everything to the pure renderer in lib/bookingNotificationTemplate.mjs
// (no Firebase / @ imports there, so it is unit-testable and previewable
// offline). Service/add-on/package NAMES and prices are resolved from the
// tenant catalog via the stored IDs; form answers are rendered against the
// form's actual field definitions — nothing is hardcoded to any tenant.

export async function notifyTeamOfNewBooking(tenantId, booking, tenant) {
  try {
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey || !tenantId || !booking) return;

    const qcMode = tenant?.bookingConfig?.qcMode === "assign" ? "assign" : "notify_all";

    // ── Recipients (unchanged logic — QC isolation + opt-in flag) ─────────────
    let recipients;
    if (qcMode === "assign") {
      // In assign mode only the QC assigned to THIS booking is notified, so two
      // QCs never learn about each other's orders. Anyone else who opted into
      // new-order alerts (owner/admin/manager) still gets it.
      const snap = await adminDb.collection("tenants").doc(tenantId)
        .collection("team").where("notifyOnNewBooking", "==", true).limit(50).get();
      const nonQcSubscribers = snap.docs
        .map((d) => d.data())
        .filter((m) => m.active !== false && m.email && m.isQc !== true)
        .map((m) => m.email.toLowerCase());
      const assignedEmail = booking.qcEmail ? String(booking.qcEmail).toLowerCase() : null;
      recipients = Array.from(new Set([...nonQcSubscribers, ...(assignedEmail ? [assignedEmail] : [])]));
    } else {
      // Single-field equality — Firestore auto-indexes this, no composite needed.
      const snap = await adminDb.collection("tenants").doc(tenantId)
        .collection("team").where("notifyOnNewBooking", "==", true).limit(50).get();
      recipients = snap.docs
        .map((d) => d.data())
        .filter((m) => m.active !== false && m.email)
        .map((m) => m.email.toLowerCase());
    }
    if (recipients.length === 0) return;

    // ── From address (branding) ─────────────────────────────────────────────
    const bizName   = tenant?.branding?.businessName || tenant?.businessName || "KyoriaOS";
    const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
    const from      = `${bizName} <${fromEmail}>`;

    // ── Resolve the tenant's OWN catalog + form so names/prices/labels come from
    //    the tenant, never hardcoded. Full catalog (no form filter) so every
    //    stored ID resolves even if the form later changed. Best-effort: if
    //    either lookup fails the email still renders with what's on the record.
    let catalog = null, form = null;
    try { catalog = await getTenantCatalog(tenantId); } catch (e) { console.warn("[notifyTeam] catalog load failed:", e?.message); }
    try { if (booking.formSlug) form = await getTenantForm(tenantId, String(booking.formSlug)); }
    catch (e) { console.warn("[notifyTeam] form load failed:", e?.message); }

    // ── Resolve assigned photographer name (best-effort) ──────────────────────
    let photographerName = "";
    if (booking.photographerId) {
      const fromCatalog = (catalog?.photographers || []).find((p) => p.id === booking.photographerId);
      if (fromCatalog?.name) photographerName = fromCatalog.name;
      else {
        try {
          const pd = await adminDb.collection("tenants").doc(tenantId)
            .collection("team").doc(String(booking.photographerId)).get();
          if (pd.exists) photographerName = pd.data()?.name || "";
        } catch { /* best-effort */ }
      }
    }

    // ── Render (pure, offline-testable template) ──────────────────────────────
    const { subject, html } = renderBookingNotificationEmail({
      booking, tenant, catalog, form, photographerName, appUrl: getAppUrl(),
    });

    const { Resend } = await import("resend");
    const resend = new Resend(resendKey);
    await Promise.all(recipients.map((to) =>
      resend.emails.send({ from, to: [to], subject, html })
        .then(() => console.log("[notifyTeam] new-order email sent to", to))
        .catch((e) => console.error("[notifyTeam] send failed to", to, ":", e?.message || e))
    ));
  } catch (e) {
    console.warn("[notifyTeamOfNewBooking]", e?.message);
  }
}
