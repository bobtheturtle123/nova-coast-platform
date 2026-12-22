import { adminDb } from "@/lib/firebase-admin";
import { resolveBookingTimezone, addMinutesToNaive } from "@/lib/timezone";
import { externalSideEffectsAllowed } from "@/lib/sandboxGuard";

// `tokenRef` is the doc holding the token; `prefix` is the field path
// ("googleCalendar" for members, "ownerGoogleCalendar" for the owner on the
// tenant doc).
async function getAccessToken(tokenRef, gcal, prefix) {
  let accessToken = gcal.accessToken;
  if (!accessToken || (gcal.expiresAt && Date.now() > gcal.expiresAt - 60000)) {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id:     process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        refresh_token: gcal.refreshToken,
        grant_type:    "refresh_token",
      }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error_description || data.error);
    accessToken = data.access_token;
    await tokenRef.update({
      [`${prefix}.accessToken`]: accessToken,
      [`${prefix}.expiresAt`]:   Date.now() + data.expires_in * 1000,
    });
  }
  return accessToken;
}

// Resolves which calendar a booking's photographer maps to, tolerant of how
// photographerId was stored: "__owner__" or the owner's uid → the owner's
// calendar (on the tenant doc); a team doc id or a team member's uid → that
// member's calendar. Returns { gcal, tokenRef, tokenPrefix } or { error, skipped }.
async function resolvePhotographerCalendar(tenantRef, tenantData, photographerId) {
  const isOwner = photographerId === "__owner__"
    || (tenantData.ownerUid && photographerId === tenantData.ownerUid);
  if (isOwner) {
    return { gcal: tenantData.ownerGoogleCalendar, tokenRef: tenantRef, tokenPrefix: "ownerGoogleCalendar" };
  }
  // Team member: try the doc id directly, then fall back to matching their uid
  // (the listing's "Assign me" stores an auth uid, not the team doc id).
  let memberDoc = await tenantRef.collection("team").doc(photographerId).get();
  if (!memberDoc.exists) {
    const q = await tenantRef.collection("team").where("uid", "==", photographerId).limit(1).get();
    if (!q.empty) memberDoc = q.docs[0];
  }
  if (!memberDoc.exists) return { error: "Photographer not found", skipped: true };
  const memberData = memberDoc.data();
  if (memberData.calendarPrefs?.writeBookings === false) return { error: "Calendar write disabled", skipped: true };
  return { gcal: memberData.googleCalendar, tokenRef: memberDoc.ref, tokenPrefix: "googleCalendar" };
}

/**
 * Push (create or update) a booking as an event on the assigned photographer's
 * Google Calendar. The event time is anchored to the PROPERTY's timezone.
 * Returns { ok, skipped?, reason?, eventId? }. Never throws for expected
 * conditions (no photographer / not connected) — those return skipped.
 */
export async function pushBookingToGcal(tenantId, bookingId) {
  // Sandbox safety: do not create real Google Calendar events during preview tests.
  if (!externalSideEffectsAllowed()) return { ok: false, skipped: true, reason: "sandbox guard active" };
  const bookingRef = adminDb.collection("tenants").doc(tenantId).collection("bookings").doc(bookingId);
  const doc = await bookingRef.get();
  if (!doc.exists) return { ok: false, reason: "Booking not found" };
  const booking = doc.data();

  if (!booking.photographerId) return { ok: false, skipped: true, reason: "No photographer assigned" };

  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenantDoc = await tenantRef.get();
  const tenantData = tenantDoc.exists ? tenantDoc.data() : {};

  const resolved = await resolvePhotographerCalendar(tenantRef, tenantData, booking.photographerId);
  if (resolved.error) return { ok: false, skipped: resolved.skipped, reason: resolved.error };
  const { gcal, tokenRef, tokenPrefix } = resolved;
  if (!gcal?.refreshToken) return { ok: false, skipped: true, reason: "Google Calendar not connected" };

  const accessToken = await getAccessToken(tokenRef, gcal, tokenPrefix);

  const primaryDate = booking.shootDate || booking.preferredDate;
  if (!primaryDate) return { ok: false, skipped: true, reason: "No scheduled date" };
  const primaryTime = booking.shootTime || booking.preferredTimeSpecific || "";

  // Property-anchored timezone (not tenant HQ, not whoever booked it).
  const timeZone = resolveBookingTimezone(booking, tenantData);

  const address = booking.fullAddress || booking.bookingAddress || booking.address || "Address TBD";
  const client  = booking.agentName || booking.clientName || booking.clientEmail || "Client";

  // Human-readable booking reference (first 8 alphanumerics, uppercased) so the
  // calendar event doesn't show a raw UUID. Mirrors lib/emailTheme.shortBookingRef.
  const bookingRefLabel = String(bookingId || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase();

  // Resolve what's being shot so the photographer sees it at a glance.
  let serviceNames = [];
  try {
    const { getTenantCatalog } = await import("@/lib/tenants");
    const { resolveBookingServiceNames } = await import("@/lib/bookingServices");
    serviceNames = resolveBookingServiceNames(booking, await getTenantCatalog(tenantId));
  } catch { /* non-fatal */ }
  const servicesLine = serviceNames.length ? `Services: ${serviceNames.join(", ")}` : null;
  const summaryServices = serviceNames.length ? ` (${serviceNames.slice(0, 3).join(", ")}${serviceNames.length > 3 ? "…" : ""})` : "";

  // Builds a calendar event body for one appointment (timed or all-day).
  function buildEventBody(dateStr, rawTime, label) {
    const timeStr = /^\d{1,2}:\d{2}$/.test(rawTime || "") ? rawTime : null;
    const summary = `Photography: ${address}${summaryServices}${label ? ` — ${label}` : ""}`;
    if (timeStr) {
      const [h, m] = timeStr.split(":").map(Number);
      const startDateTime = `${dateStr}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
      const durationMin = Number(booking.shootDuration) > 0 ? Number(booking.shootDuration) : 120;
      const endDateTime = addMinutesToNaive(dateStr, h, m, durationMin);
      return {
        summary,
        description: [
          `Client: ${client}`,
          booking.clientEmail ? `Email: ${booking.clientEmail}` : null,
          booking.clientPhone ? `Phone: ${booking.clientPhone}` : null,
          servicesLine,
          `Time: ${timeStr} (${timeZone})`,
          booking.notes ? `Notes: ${booking.notes}` : null,
          bookingRefLabel ? `Booking ref: #${bookingRefLabel}` : null,
        ].filter(Boolean).join("\n"),
        location: address,
        start: { dateTime: startDateTime, timeZone },
        end:   { dateTime: endDateTime,   timeZone },
      };
    }
    const allDayEndDate = (() => {
      const d = new Date(dateStr + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    })();
    return {
      summary,
      description: [`Client: ${client}`, servicesLine, bookingRefLabel ? `Booking ref: #${bookingRefLabel}` : null].filter(Boolean).join("\n"),
      location: address,
      start: { date: dateStr },
      end:   { date: allDayEndDate },
    };
  }

  // Create or update one event; returns the event id, or throws on API error.
  async function upsertEvent(eventBody, existingEventId) {
    let id = existingEventId;
    let res;
    if (id) {
      res = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`,
        { method: "PUT", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(eventBody) }
      );
      if (res.status === 404 || res.status === 410) id = null; // event gone — recreate
    }
    if (!id) {
      res = await fetch(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events",
        { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(eventBody) }
      );
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err.error?.message || "Google Calendar API error";
      // Token was granted without write access (connected before the events
      // scope existed, or the calendar permission was declined at consent).
      if (res.status === 403 && /scope/i.test(msg)) {
        throw new Error("Google Calendar is connected without write access. Disconnect and reconnect it, and allow calendar access when Google asks.");
      }
      throw new Error(msg);
    }
    return (await res.json()).id;
  }

  async function deleteEvent(id) {
    if (!id) return;
    try {
      await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (e) { console.error("[pushBookingToGcal] delete stale event failed:", e?.message); }
  }

  // Primary appointment — a failure here is the booking's main event, so surface it.
  let primaryId;
  try {
    primaryId = await upsertEvent(buildEventBody(primaryDate, primaryTime, null), booking.gcalEventId);
  } catch (e) {
    return { ok: false, reason: e?.message || "Google Calendar API error" };
  }

  // Additional appointments — each gets its own event, tracked by its STABLE
  // appointment id (not by array position) so reordering or deleting a middle
  // appointment can never overwrite or duplicate another one's event. Legacy
  // bookings tracked events in the parallel-index array `gcalAdditionalEventIds`
  // and may not have appointment ids yet; we migrate by falling back to the
  // index when an appointment has no id.
  const additional   = Array.isArray(booking.additionalAppointments) ? booking.additionalAppointments : [];
  const prevAddlIds  = Array.isArray(booking.gcalAdditionalEventIds) ? booking.gcalAdditionalEventIds : [];
  const prevMap      = booking.gcalAdditionalEventMap && typeof booking.gcalAdditionalEventMap === "object"
    ? booking.gcalAdditionalEventMap : {};
  const keyFor = (a, i) => (a && typeof a.id === "string" && a.id) ? a.id : `idx${i}`;

  const nextMap = {};
  const activeKeys = new Set();
  for (let i = 0; i < additional.length; i++) {
    const a = additional[i] || {};
    if (!a.date) continue;
    const key = keyFor(a, i);
    activeKeys.add(key);
    const priorEventId = prevMap[key] ?? prevAddlIds[i] ?? null; // migrate legacy index
    try {
      nextMap[key] = await upsertEvent(buildEventBody(a.date, a.time, a.label || `Appt ${i + 2}`), priorEventId);
    } catch (e) {
      console.error(`[pushBookingToGcal] additional appt ${key} failed:`, e?.message);
      if (priorEventId) nextMap[key] = priorEventId; // keep any prior id so we don't orphan it
    }
  }
  // Remove events for appointments deleted since the last sync — both the new
  // id-keyed map and any leftover legacy index entries.
  for (const [k, id] of Object.entries(prevMap)) {
    if (!activeKeys.has(k) && id) await deleteEvent(id);
  }
  for (let i = 0; i < prevAddlIds.length; i++) {
    const legacyId = prevAddlIds[i];
    if (legacyId && !Object.values(nextMap).includes(legacyId)) await deleteEvent(legacyId);
  }

  await bookingRef.update({
    gcalEventId: primaryId,
    gcalAdditionalEventMap: nextMap,
    gcalAdditionalEventIds: [], // legacy index array retired in favor of the map
    gcalSyncedAt: new Date().toISOString(),
    gcalTimeZone: timeZone,
  });
  return { ok: true, eventId: primaryId, additionalEventMap: nextMap, timeZone };
}

// Delete a booking's Google Calendar event (used on cancel / postpone). Clears
// gcalEventId so a later reschedule creates a fresh event. Safe to call when
// nothing is connected — returns skipped.
export async function deleteBookingGcalEvent(tenantId, bookingId) {
  // Sandbox safety: do not touch real Google Calendar events during preview tests.
  if (!externalSideEffectsAllowed()) return { ok: false, skipped: true, reason: "sandbox guard active" };
  const bookingRef = adminDb.collection("tenants").doc(tenantId).collection("bookings").doc(bookingId);
  const doc = await bookingRef.get();
  if (!doc.exists) return { ok: false, reason: "Booking not found" };
  const booking = doc.data();
  const mapIds  = booking.gcalAdditionalEventMap && typeof booking.gcalAdditionalEventMap === "object"
    ? Object.values(booking.gcalAdditionalEventMap).filter(Boolean) : [];
  const addlIds = [
    ...(Array.isArray(booking.gcalAdditionalEventIds) ? booking.gcalAdditionalEventIds.filter(Boolean) : []),
    ...mapIds,
  ];
  if (!booking.gcalEventId && addlIds.length === 0) return { ok: false, skipped: true, reason: "No calendar event" };
  if (!booking.photographerId) return { ok: false, skipped: true, reason: "No photographer" };

  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenantDoc = await tenantRef.get();
  const tenantData = tenantDoc.exists ? tenantDoc.data() : {};

  const resolved = await resolvePhotographerCalendar(tenantRef, tenantData, booking.photographerId);
  if (resolved.error) return { ok: false, skipped: resolved.skipped, reason: resolved.error };
  const { gcal, tokenRef, tokenPrefix } = resolved;
  if (!gcal?.refreshToken) {
    // Nothing to delete via API — just forget the ids.
    await bookingRef.update({ gcalEventId: null, gcalAdditionalEventIds: [], gcalAdditionalEventMap: {} });
    return { ok: false, skipped: true, reason: "Google Calendar not connected" };
  }

  try {
    const accessToken = await getAccessToken(tokenRef, gcal, tokenPrefix);
    const ids = [booking.gcalEventId, ...addlIds].filter(Boolean);
    for (const id of ids) {
      await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch((e) => console.error("[deleteBookingGcalEvent] one event failed:", e?.message));
    }
  } catch (e) {
    console.error("[deleteBookingGcalEvent]", e?.message);
  }
  await bookingRef.update({ gcalEventId: null, gcalAdditionalEventIds: [], gcalAdditionalEventMap: {} });
  return { ok: true };
}
