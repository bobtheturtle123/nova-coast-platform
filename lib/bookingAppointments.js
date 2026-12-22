// Stable, de-duplicated handling of a booking's ADDITIONAL appointments
// (Appt 2, 3, … — e.g. a return visit or a separate twilight shoot).
//
// Historically these were stored as a bare `{ date, time }` array and tracked
// on Google Calendar by PARALLEL INDEX (gcalAdditionalEventIds[i]). Reordering
// or deleting a middle appointment shifted every index, so events were
// overwritten onto the wrong appointment or duplicated. Giving each appointment
// a persistent `id` lets its calendar event and .ics UID stay fixed for its
// whole life, independent of position — the fix the audit (#5) asks for.

import { randomUUID } from "crypto";

function shortId() {
  try { return randomUUID().replace(/-/g, "").slice(0, 10); }
  catch { return Math.random().toString(36).slice(2, 12); }
}

// Normalize the additionalAppointments array: keep any existing stable id,
// assign one when missing, and clamp the stored shape. `prev` is the previously
// saved array — used only as a best-effort source of ids the client may have
// dropped (matched positionally against entries that still lack an id).
export function sanitizeAdditionalAppointments(list, prev = []) {
  if (!Array.isArray(list)) return [];
  const prevArr = Array.isArray(prev) ? prev : [];
  const usedIds = new Set();
  const out = [];
  list.forEach((raw, i) => {
    const a = raw && typeof raw === "object" ? raw : {};
    let id = typeof a.id === "string" && a.id.trim() ? a.id.trim() : "";
    if (!id && prevArr[i] && typeof prevArr[i].id === "string") id = prevArr[i].id;
    if (!id || usedIds.has(id)) id = shortId();
    usedIds.add(id);
    const appt = {
      id,
      date: a.date ? String(a.date).split("T")[0] : null,
      time: a.time ? String(a.time) : null,
    };
    if (a.label) appt.label = String(a.label).slice(0, 80);
    if (a.twilight === true || a.type === "twilight") appt.twilight = true;
    out.push(appt);
  });
  return out;
}

// Diff two sanitized appointment arrays by id → which appointments are newly
// added or had their date/time changed (and therefore need a fresh notice).
// Returns the NEW appointment objects that are added-or-changed.
export function changedAppointments(nextList, prevList) {
  const next = Array.isArray(nextList) ? nextList : [];
  const prev = Array.isArray(prevList) ? prevList : [];
  const prevById = new Map(prev.filter((p) => p && p.id).map((p) => [p.id, p]));
  return next.filter((a) => {
    if (!a || !a.date) return false; // nothing to notify about without a date
    const before = a.id ? prevById.get(a.id) : null;
    if (!before) return true; // newly added
    return before.date !== a.date || (before.time || null) !== (a.time || null);
  });
}

// Stable .ics UID for one additional appointment, so a reschedule UPDATES the
// recipient's existing event in place rather than creating a duplicate.
export function appointmentIcsUid(bookingId, apptId) {
  return `booking-${bookingId}-appt-${apptId}@kyoriaos.com`;
}
