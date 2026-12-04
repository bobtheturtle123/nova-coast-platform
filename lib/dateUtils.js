/**
 * Safely convert a Firestore Timestamp, plain Date, seconds-based object,
 * or ISO string into a JavaScript Date — returns null if conversion fails
 * instead of throwing or returning an Invalid Date.
 */
export function safeDate(val) {
  if (!val) return null;
  // Native Firestore Timestamp (.toDate())
  if (typeof val.toDate === "function") {
    try {
      const d = val.toDate();
      return isNaN(d.getTime()) ? null : d;
    } catch { return null; }
  }
  // Serialized Firestore Timestamp { _seconds, _nanoseconds }
  if (val._seconds != null) {
    const d = new Date(val._seconds * 1000);
    return isNaN(d.getTime()) ? null : d;
  }
  // Already a Date
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val;
  }
  // Pure "YYYY-MM-DD" date string: parse as LOCAL midnight, never UTC, so the
  // calendar day never shifts backward in US timezones.
  if (typeof val === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val.trim());
    if (m) {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return isNaN(d.getTime()) ? null : d;
    }
  }
  // ISO string or numeric timestamp
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Timezone-safe date formatter shared by server and client components. A shoot
 * date stored as a plain "YYYY-MM-DD" string is parsed as local midnight (via
 * safeDate) so it never renders as the previous day. Returns "" when empty.
 */
export function formatLocalDate(
  val,
  opts = { weekday: "short", month: "long", day: "numeric", year: "numeric" },
  locale = "en-US",
) {
  const d = safeDate(val);
  return d ? d.toLocaleDateString(locale, opts) : "";
}
