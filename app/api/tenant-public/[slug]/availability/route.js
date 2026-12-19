import { getTenantBySlug } from "@/lib/tenants";
import { adminDb } from "@/lib/firebase-admin";
import { rateLimit } from "@/lib/rateLimit";
import { resolveTenantTimezone } from "@/lib/timezone";

/**
 * GET /api/tenant-public/[slug]/availability?date=YYYY-MM-DD
 *
 * Returns available time slots for a given date based on the tenant's
 * availability config (mode: "slots" | "real").
 * In "real" mode, considers photographer count: a slot is only blocked when
 * all active photographers are already booked in that window.
 */
export async function GET(req, { params }) {
  const rl = await rateLimit(req, `availability:${params.slug}`, 60, 3600);
  if (rl.limited) return Response.json({ error: "Too many requests" }, { status: 429 });

  const { slug } = params;
  const url  = new URL(req.url);
  const date = url.searchParams.get("date"); // "YYYY-MM-DD"

  if (!date) return Response.json({ error: "date required" }, { status: 400 });

  const tenant = await getTenantBySlug(slug);
  if (!tenant) return Response.json({ error: "Tenant not found" }, { status: 404 });

  const avail = tenant.bookingConfig?.availability || {};
  const mode        = avail.mode           || "slots";
  const start       = avail.businessHours?.start || "08:00";
  const end         = avail.businessHours?.end   || "18:00";
  const workingDays = avail.businessHours?.days  || ["mon","tue","wed","thu","fri"];
  const intervalMin = Number(avail.intervalMinutes) || 30;
  const defaultDurationMin = Number(avail.defaultDuration) || 120;
  // Two INDEPENDENT buffers. `bufferMinutes` is the before-shoot (prep/travel)
  // buffer reserved ahead of each existing commitment; `bufferAfterMinutes` is
  // the after-shoot (wrap/travel) buffer reserved behind it. They must never be
  // conflated: earlier code applied the before-buffer as the after-tail, which
  // blocked a full before-buffer's worth of time after every appointment.
  // Each existing commitment therefore reserves
  //   [start - beforeBuffer, end + afterBuffer]
  // and a candidate slot is blocked only when its own [start, end] overlaps a
  // reserved window. The candidate is NOT additionally padded, so e.g. an appt
  // ending 12:00 with a 30-min after-buffer frees the 12:30 slot (reserved to
  // 12:30, and 12:30 is not < 12:30). When after-buffer is unset it falls back
  // to the before-buffer value to preserve prior behaviour for tenants who only
  // ever configured one buffer.
  const bufferBeforeMin = Number(avail.bufferMinutes) || 30;
  const bufferAfterMin  = avail.bufferAfterMinutes == null
    ? bufferBeforeMin
    : (Number(avail.bufferAfterMinutes) || 0);

  // Check if the requested date falls on a working day
  const DAY_KEYS = ["sun","mon","tue","wed","thu","fri","sat"];
  const requestedDayKey = DAY_KEYS[new Date(date + "T12:00:00").getDay()];
  if (!workingDays.includes(requestedDayKey)) {
    return Response.json({ slots: [] });
  }

  // Build all candidate slots within business hours
  const allSlots = buildSlots(start, end, intervalMin);

  // The studio's local timezone. Business-hours slots are naive local
  // wall-clock ("HH:MM"), so Google-synced busy windows (stored as UTC ISO
  // instants) must be converted into THIS zone before comparing — otherwise
  // a 5pm local busy block (e.g. 01:00Z) would never line up with the 17:00
  // slot, and would even be filed under the wrong UTC date.
  const tenantTz = resolveTenantTimezone(tenant);

  // ── Check admin time blocks (always, regardless of mode) ─────────────────
  // Widen the query by ±1 day: a block that falls on `date` in local time can
  // carry a UTC-derived startDate/endDate that lands on the neighbouring day,
  // so a same-day-only filter would miss it. We re-check true local coverage
  // per block below.
  const dayBefore = shiftDate(date, -1);
  const dayAfter  = shiftDate(date, 1);

  const blocksSnap = await adminDb
    .collection("tenants")
    .doc(tenant.id)
    .collection("timeBlocks")
    .where("startDate", "<=", dayAfter)
    .get();

  const candidateBlocks = blocksSnap.docs
    .map((d) => d.data())
    .filter((b) => !b.endDate || b.endDate >= dayBefore);

  // Any full-day block whose (local) date range covers this day → no slots.
  const fullDayCoversDate = candidateBlocks.some((b) => {
    if (b.startTime && b.endTime) return false; // timed, handled below
    const sd = String(b.startDate || "").slice(0, 10);
    const ed = String(b.endDate || b.startDate || "").slice(0, 10);
    return sd && sd <= date && ed >= date;
  });
  if (fullDayCoversDate) return Response.json({ slots: [] });

  // Time-ranged blocks: build blocked windows (minutes-of-day on `date`) to
  // subtract from slots. startTime/endTime may be "HH:MM" (manual quick
  // blocks) OR full ISO datetime strings (Google-synced busy windows + admin
  // timed blocks).
  // Reserve the before-shoot buffer ahead of each busy window and the
  // after-shoot buffer behind it, so a new booking can't crowd either edge of
  // an existing commitment. e.g. a busy block 11:00–12:00 with before=60/
  // after=30 reserves 10:00–12:30; the next bookable 2h slot is 12:30 (not
  // 12:30 ≮ 12:30), and a shoot ending after 10:00 is blocked. Matches the
  // buffers applied to existing bookings in "real" mode below.
  const timedBlocks = candidateBlocks
    .filter((b) => b.startTime && b.endTime)
    .map((b) => blockWindowForDate(b, date, tenantTz))
    .filter(Boolean)
    .map((w) => ({ start: w.start - bufferBeforeMin, end: w.end + bufferAfterMin }));

  if (mode === "slots") {
    if (timedBlocks.length === 0) return Response.json({ slots: allSlots });
    const available = allSlots.filter((slot) => {
      const slotMin = timeToMinutes(slot);
      const slotEnd = slotMin + defaultDurationMin;
      return !timedBlocks.some((b) => slotMin < b.end && slotEnd > b.start);
    });
    return Response.json({ slots: available });
  }

  // "real" mode: fetch bookings + photographer count for capacity-aware blocking
  const [bookingsSnap, teamSnap] = await Promise.all([
    adminDb
      .collection("tenants")
      .doc(tenant.id)
      .collection("bookings")
      .where("preferredDate", "==", date)
      .where("status", "in", ["confirmed", "requested", "completed"])
      .get(),
    adminDb
      .collection("tenants")
      .doc(tenant.id)
      .collection("team")
      .where("status", "in", ["active", "approved"])
      .get(),
  ]);

  // Capacity = number of active photographers (minimum 1)
  const photographerCount = Math.max(1, teamSnap.size);

  // Build blocked windows from existing bookings, using per-booking duration
  const blockedByBookings = bookingsSnap.docs.map((d) => {
    const b = d.data();
    const time = parseTime(b.preferredTime || b.shootTime);
    if (time === null) return null;
    const bookingDuration = Number(b.shootDuration) || defaultDurationMin;
    return { start: time - bufferBeforeMin, end: time + bookingDuration + bufferAfterMin };
  }).filter(Boolean);

  const available = allSlots.filter((slot) => {
    const slotMin = timeToMinutes(slot);
    const slotEnd = slotMin + defaultDurationMin;

    // Block if any admin time block overlaps
    if (timedBlocks.some((b) => slotMin < b.end && slotEnd > b.start)) return false;

    // Block only when all photographers are booked (overlap count >= capacity)
    const overlapCount = blockedByBookings.filter((b) => slotMin < b.end && slotEnd > b.start).length;
    return overlapCount < photographerCount;
  });

  return Response.json({ slots: available });
}

// ── helpers ──────────────────────────────────────────────────────────────────

function buildSlots(start, end, intervalMin) {
  const slots = [];
  let cur = timeToMinutes(start);
  const endMin = timeToMinutes(end);
  while (cur < endMin) {
    slots.push(minutesToTime(cur));
    cur += intervalMin;
  }
  return slots;
}

function timeToMinutes(t) {
  if (!t || typeof t !== "string") return 0;
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Shift a "YYYY-MM-DD" date by whole days without timezone drift.
function shiftDate(date, days) {
  const [y, m, d] = String(date).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

// Local calendar date ("YYYY-MM-DD") + minutes-of-day for an instant, as seen
// in `tz`. Used to map UTC busy instants onto the studio's local slot grid.
function zonedParts(instant, tz) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d).reduce((o, p) => { o[p.type] = p.value; return o; }, {});
    let hour = parseInt(parts.hour, 10);
    if (hour === 24) hour = 0; // some runtimes emit "24" for midnight
    const minute = parseInt(parts.minute, 10);
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: (hour || 0) * 60 + (minute || 0),
    };
  } catch {
    return null;
  }
}

/**
 * Resolve a timed block to its blocked window (minutes-of-day) on the
 * requested local `date`, or null if it doesn't touch that day.
 * Two stored formats:
 *   - "HH:MM"           → manual quick blocks; naive local, apply across the
 *                         block's own startDate..endDate range.
 *   - full ISO datetime → Google-synced + admin timed blocks; convert the UTC
 *                         instant into the studio's local zone first.
 * Windows spanning across `date` are clamped to the day's edges (00:00 /
 * end-of-day) so multi-hour and overnight busy blocks still subtract.
 */
function blockWindowForDate(b, date, tz) {
  const startVal = b.startTime;
  const endVal   = b.endTime;

  // "HH:MM" manual quick block — applies on its own local date range.
  if (/^\d{1,2}:\d{2}$/.test(startVal)) {
    const sd = String(b.startDate || "").slice(0, 10);
    const ed = String(b.endDate || b.startDate || "").slice(0, 10);
    if (!sd || date < sd || date > ed) return null;
    const s = timeToMinutes(startVal);
    const e = timeToMinutes(endVal);
    return e > s ? { start: s, end: e } : null;
  }

  // ISO datetime → zoned to the studio timezone.
  const s = zonedParts(startVal, tz);
  const e = zonedParts(endVal, tz);
  if (!s || !e) return null;
  if (s.date > date) return null; // starts after this day
  if (e.date < date) return null; // ends before this day
  const start = s.date < date ? 0 : s.minutes;
  const end   = e.date > date ? 24 * 60 : e.minutes;
  return end > start ? { start, end } : null;
}

function minutesToTime(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function parseTime(val) {
  if (!val) return null;
  if (/^\d{1,2}:\d{2}$/.test(val)) return timeToMinutes(val);
  if (val === "morning")   return timeToMinutes("08:00");
  if (val === "afternoon") return timeToMinutes("12:00");
  return null;
}
