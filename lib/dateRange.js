// Shared date-range resolver for the Super Admin portal.
//
// Every analytics surface accepts a `range` query param (today | 7d | 30d |
// 90d | month | year | all | custom) plus optional `start`/`end` ISO dates for
// custom. This resolves a preset into concrete [start, end) bounds, the list of
// YYYY-MM month keys the range touches (for the monthly `_platformStats`
// counters), and whether the range aligns to whole calendar months.
//
// `wholeMonths` matters for honesty: the usage counters are stored per calendar
// month only, so a sub-month range (e.g. "today", "7d") cannot be measured
// exactly from them — callers tag that usage as "estimated" rather than
// pretending a precise number. See lib/platformCosts.js.

export const RANGE_PRESETS = [
  { key: "today", label: "Today" },
  { key: "7d",    label: "Last 7 days" },
  { key: "30d",   label: "Last 30 days" },
  { key: "90d",   label: "Last 90 days" },
  { key: "month", label: "This month" },
  { key: "year",  label: "This year" },
  { key: "all",   label: "All time" },
];

function monthKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Enumerate YYYY-MM keys from start to end inclusive.
function monthKeysBetween(start, end) {
  const keys = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cur <= last) {
    keys.push(monthKey(cur));
    cur.setMonth(cur.getMonth() + 1);
  }
  return keys;
}

function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

// Returns { key, label, start, end, monthKeys, wholeMonths }.
// `now` is injectable for tests. `end` is exclusive (the instant after the
// range) so Firestore `< end` range queries are clean.
export function resolveRange(rangeKey, { start: customStart, end: customEnd, now = new Date() } = {}) {
  const n = new Date(now);
  let start, end = new Date(n.getTime() + 1); // default end = just after "now"
  let key = rangeKey || "30d";
  let label = (RANGE_PRESETS.find((r) => r.key === key)?.label) || "Last 30 days";

  switch (key) {
    case "today":
      start = startOfDay(n);
      break;
    case "7d":
      start = startOfDay(new Date(n.getTime() - 6 * 864e5));
      break;
    case "30d":
      start = startOfDay(new Date(n.getTime() - 29 * 864e5));
      break;
    case "90d":
      start = startOfDay(new Date(n.getTime() - 89 * 864e5));
      break;
    case "month":
      start = new Date(n.getFullYear(), n.getMonth(), 1);
      break;
    case "year":
      start = new Date(n.getFullYear(), 0, 1);
      break;
    case "all":
      start = new Date(2020, 0, 1); // platform predates no data before this
      label = "All time";
      break;
    case "custom": {
      const s = customStart ? new Date(customStart) : null;
      const e = customEnd ? new Date(customEnd) : null;
      start = s && !isNaN(s) ? startOfDay(s) : startOfDay(new Date(n.getTime() - 29 * 864e5));
      // custom end is inclusive of the chosen day → exclusive next midnight
      end = e && !isNaN(e) ? new Date(startOfDay(e).getTime() + 864e5) : end;
      label = "Custom range";
      break;
    }
    default:
      key = "30d";
      start = startOfDay(new Date(n.getTime() - 29 * 864e5));
      label = "Last 30 days";
  }

  const monthKeys = monthKeysBetween(start, new Date(end.getTime() - 1));

  // Whole-month alignment: start is the 1st at 00:00 AND end is the 1st of a
  // later month (or exactly "now" for ranges that intentionally end today).
  const startsOnFirst = start.getDate() === 1 && start.getHours() === 0 && start.getMinutes() === 0;
  const endExclusive = new Date(end.getTime());
  const endsOnMonthBoundary = endExclusive.getDate() === 1 && endExclusive.getHours() === 0 && endExclusive.getMinutes() === 0;
  const wholeMonths = key === "all" || key === "year" || (startsOnFirst && endsOnMonthBoundary);

  return { key, label, start, end, monthKeys, wholeMonths };
}

export { monthKey, monthKeysBetween };
