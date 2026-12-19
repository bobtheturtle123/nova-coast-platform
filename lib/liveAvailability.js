// Live availability verification used at booking confirmation time.
//
// Before a customer is charged / a booking is written, we re-verify the
// requested window against (a) the studio's own existing bookings (capacity
// aware, "real" mode only) and (b) the assigned photographer's connected
// Google Calendar via the freeBusy API.
//
// Fail-closed on Google errors: if we cannot verify a connected calendar, we
// do NOT assume the slot is free and do NOT let the charge proceed — the
// caller surfaces "couldn't verify, pick another time or contact us".
// Fail-open on our own infrastructure errors (Firestore read hiccups): a
// transient backend glitch must not block a legitimate paying customer.

import { adminDb } from "@/lib/firebase-admin";
import { resolveTenantTimezone } from "@/lib/timezone";
import { fetchBusyIntervals } from "@/lib/googleCalendar";

// "HH:MM" | "morning" | "afternoon" → minutes-of-day, else null.
function parseTimeVal(val) {
  if (!val) return null;
  if (/^\d{1,2}:\d{2}$/.test(val)) {
    const [h, m] = val.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  }
  if (val === "morning")   return 8 * 60;
  if (val === "afternoon") return 12 * 60;
  return null;
}

// UTC instant for a wall-clock minute-of-day on `dateStr` as seen in `tz`.
// Guess the instant as if UTC, measure what wall clock `tz` shows for that
// guess, and correct by the offset. Good across standard DST (not the ~1hr/yr
// ambiguous transition instants, which are not relevant to shoot scheduling).
function zonedWallClockToUtc(dateStr, minutes, tz) {
  const [y, mo, d] = String(dateStr).split("-").map(Number);
  const hh = Math.floor(minutes / 60);
  const mm = ((minutes % 60) + 60) % 60;
  const utcGuess = Date.UTC(y, (mo || 1) - 1, d || 1, hh, mm, 0);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date(utcGuess)).reduce((o, p) => { o[p.type] = p.value; return o; }, {});
    let hour = parseInt(parts.hour, 10);
    if (hour === 24) hour = 0;
    const asTz = Date.UTC(+parts.year, +parts.month - 1, +parts.day, hour, +parts.minute, 0);
    const offset = asTz - utcGuess; // ms tz is ahead of UTC at this instant
    return new Date(utcGuess - offset);
  } catch {
    return new Date(utcGuess);
  }
}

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

// Resolve which connected calendar to verify, mirroring pushGcal's resolution
// so the check targets exactly the calendar a booking would be written to.
// Returns { gcal, tokenRef, tokenPrefix } or null when nothing to check.
async function resolveCalendar(tenantRef, tenantData, photographerId) {
  const isOwner = !photographerId
    || photographerId === "__owner__"
    || (tenantData.ownerUid && photographerId === tenantData.ownerUid);
  if (isOwner) {
    const gcal = tenantData.ownerGoogleCalendar;
    return gcal?.refreshToken ? { gcal, tokenRef: tenantRef, tokenPrefix: "ownerGoogleCalendar" } : null;
  }
  let memberDoc = await tenantRef.collection("team").doc(photographerId).get();
  if (!memberDoc.exists) {
    const q = await tenantRef.collection("team").where("uid", "==", photographerId).limit(1).get();
    if (!q.empty) memberDoc = q.docs[0];
  }
  if (!memberDoc.exists) return null;
  const gcal = memberDoc.data().googleCalendar;
  if (gcal?.syncEnabled === false) return null; // owner turned this member's calendar off
  return gcal?.refreshToken ? { gcal, tokenRef: memberDoc.ref, tokenPrefix: "googleCalendar" } : null;
}

/**
 * Verify a requested booking window is actually available.
 *
 * @returns {Promise<{ ok: boolean, status: "ok"|"conflict"|"google_error", reason?: string }>}
 */
export async function checkBookingAvailability({
  tenant, date, time, durationMin,
  bufferMin = 30, bufferBeforeMin, bufferAfterMin,
  photographerId = null, mode = "slots",
}) {
  if (!tenant?.id || !date) return { ok: true, status: "ok" }; // nothing to verify

  const startMinute = parseTimeVal(time);
  // No resolvable specific time → we can't verify a window; don't block.
  if (startMinute === null) return { ok: true, status: "ok" };

  const duration = Number(durationMin) > 0 ? Number(durationMin) : 120;
  // Two INDEPENDENT buffers, matching the slot-grid in the availability route:
  // each existing commitment reserves [start - before, end + after], and the
  // candidate window is its bare [start, end]. `bufferMin` is kept only as a
  // legacy fallback for callers that still pass a single buffer. Never apply
  // the before-buffer as the after-buffer, or vice versa.
  const beforeBuf = (() => {
    const v = bufferBeforeMin != null ? bufferBeforeMin : bufferMin;
    return Number(v) >= 0 ? Number(v) : 30;
  })();
  const afterBuf = (() => {
    const v = bufferAfterMin != null ? bufferAfterMin : bufferMin;
    return Number(v) >= 0 ? Number(v) : 30;
  })();
  const slotStart = startMinute;
  const slotEnd   = startMinute + duration;

  const tenantRef = adminDb.collection("tenants").doc(tenant.id);

  // ── 1. Internal capacity check (real/live mode only) ──────────────────────
  // Preserves slots-mode behavior (UI-only filtering) while giving real mode a
  // hard server-side guard. A slot is taken only when every active
  // photographer already overlaps it.
  if (mode === "real") {
    try {
      const [bookingsSnap, teamSnap] = await Promise.all([
        tenantRef.collection("bookings")
          .where("preferredDate", "==", date)
          .where("status", "in", ["confirmed", "requested", "completed", "in_progress", "editing", "delivered"])
          .get(),
        tenantRef.collection("team")
          .where("status", "in", ["active", "approved"]).get(),
      ]);
      const capacity = Math.max(1, teamSnap.size);
      const overlap = bookingsSnap.docs.map((d) => d.data()).filter((b) => {
        const t = parseTimeVal(b.preferredTimeSpecific || b.shootTime || b.preferredTime);
        if (t === null) return false;
        const dur = Number(b.shootDuration) || duration;
        const bStart = t - beforeBuf;
        const bEnd   = t + dur + afterBuf;
        return slotStart < bEnd && slotEnd > bStart;
      }).length;
      if (overlap >= capacity) {
        return { ok: false, status: "conflict", reason: "That time was just taken. Please choose another time." };
      }
    } catch (e) {
      // Fail open on our own read errors — never block a paying customer on a
      // transient Firestore glitch.
      console.error("[liveAvailability] internal capacity check failed:", e?.message);
    }
  }

  // ── 2. Google Calendar freeBusy check (when a calendar is connected) ──────
  let tenantData;
  try {
    const tDoc = await tenantRef.get();
    tenantData = tDoc.exists ? tDoc.data() : {};
  } catch (e) {
    console.error("[liveAvailability] tenant fetch failed:", e?.message);
    return { ok: true, status: "ok" }; // infra error → fail open
  }

  let resolved;
  try {
    resolved = await resolveCalendar(tenantRef, tenantData, photographerId);
  } catch (e) {
    console.error("[liveAvailability] calendar resolve failed:", e?.message);
    resolved = null;
  }
  if (!resolved) return { ok: true, status: "ok" }; // no connected calendar → nothing to verify

  const tz = resolveTenantTimezone(tenant);
  // Query window: a busy event B conflicts when its reserved span
  // [B.start - before, B.end + after] overlaps the shoot [slotStart, slotEnd],
  // i.e. B.start < slotEnd + before AND B.end > slotStart - after. So fetch the
  // window [slotStart - after, slotEnd + before] and treat any raw busy overlap
  // as a conflict. This mirrors the slot-grid's independent before/after
  // buffers (a prior commitment needs its own after-buffer behind it before our
  // shoot starts, and its own before-buffer ahead of it after our shoot ends).
  const winStart = zonedWallClockToUtc(date, slotStart - afterBuf, tz);
  const winEnd   = zonedWallClockToUtc(date, slotEnd + beforeBuf, tz);
  if (!(winEnd > winStart)) return { ok: true, status: "ok" };

  try {
    const accessToken = await getAccessToken(resolved.tokenRef, resolved.gcal, resolved.tokenPrefix);
    const calendarId  = resolved.gcal.calendarId?.trim() || "primary";
    const result = await fetchBusyIntervals(accessToken, calendarId, winStart.toISOString(), winEnd.toISOString());
    if (result.error) {
      console.error("[liveAvailability] freeBusy error:", result.error);
      return { ok: false, status: "google_error", reason: "We couldn't verify calendar availability right now. Please try again in a moment or contact us to confirm this time." };
    }
    // freeBusy clips busy windows to the query range, so any returned interval
    // that genuinely overlaps the window is a conflict.
    const conflict = (result.items || []).some((b) => {
      const bs = new Date(b.start).getTime();
      const be = new Date(b.end).getTime();
      return bs < winEnd.getTime() && be > winStart.getTime();
    });
    if (conflict) {
      return { ok: false, status: "conflict", reason: "That time is no longer available on the photographer's calendar. Please choose another time." };
    }
    return { ok: true, status: "ok" };
  } catch (e) {
    // Token refresh / network failure → fail closed (do not assume free).
    console.error("[liveAvailability] google check failed:", e?.message);
    return { ok: false, status: "google_error", reason: "We couldn't verify calendar availability right now. Please try again in a moment or contact us to confirm this time." };
  }
}

// ── Simultaneous-request guard ───────────────────────────────────────────────
// A short-lived lock keyed by photographer + date + start minute, so two
// concurrent checkout attempts can't both pass the availability check and both
// charge for the same slot. Best-effort: infrastructure errors fail open.

const SLOT_LOCK_TTL_MS = 3 * 60 * 1000; // 3 minutes

function slotLockId(photographerId, date, time) {
  const who = (photographerId || "__owner__").replace(/[^a-zA-Z0-9_-]/g, "");
  const t = String(time || "").replace(/[^0-9]/g, "");
  return `${who}__${date}__${t}`.slice(0, 480);
}

/**
 * Try to reserve a slot. Returns { acquired, release }. `release()` is always
 * safe to call. On any infra error we fail open (acquired:true, no-op release).
 */
export async function acquireSlotLock({ tenantId, photographerId, date, time, bookingId }) {
  if (!tenantId || !date || !time) return { acquired: true, release: async () => {} };
  const id = slotLockId(photographerId, date, time);
  const ref = adminDb.collection("tenants").doc(tenantId).collection("slotLocks").doc(id);
  try {
    const acquired = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const now = Date.now();
      const data = snap.exists ? snap.data() : null;
      if (data && typeof data.expiresAt === "number" && data.expiresAt > now && data.bookingId !== bookingId) {
        return false; // held by another in-flight request
      }
      tx.set(ref, { bookingId: bookingId || null, expiresAt: now + SLOT_LOCK_TTL_MS, createdAt: now });
      return true;
    });
    return {
      acquired,
      release: async () => {
        try { await ref.delete(); } catch { /* lock will expire on its own */ }
      },
    };
  } catch (e) {
    console.error("[liveAvailability] slot lock failed (failing open):", e?.message);
    return { acquired: true, release: async () => {} };
  }
}
