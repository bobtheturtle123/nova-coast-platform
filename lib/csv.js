// Minimal, dependency-free CSV builder for Super Admin exports.
//
// Quotes per RFC 4180 and guards against CSV/formula injection (a leading
// =, +, -, @, tab or CR in a field is prefixed with ' so spreadsheet apps
// do not execute it). Values of null/undefined render as empty cells — we
// never fabricate a 0 for missing data (owner's "never treat unknown as
// zero" rule is honored by callers passing null, which stays blank here).

function cell(v) {
  if (v === null || v === undefined) return "";
  let s = typeof v === "string" ? v : String(v);
  // Formula-injection guard.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  // Quote if it contains comma, quote, newline.
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

// rows: array of objects. columns: [{ key, label }] (label optional → key).
// Returns a CSV string with a header row.
export function toCsv(rows, columns) {
  const cols = (columns && columns.length)
    ? columns
    : Object.keys(rows[0] || {}).map((k) => ({ key: k, label: k }));
  const header = cols.map((c) => cell(c.label ?? c.key)).join(",");
  const body = (rows || []).map((r) => cols.map((c) => cell(r[c.key])).join(",")).join("\r\n");
  return body ? `${header}\r\n${body}` : header;
}

// Build a Response (App Router route handler) that downloads as a CSV file.
export function csvResponse(csv, filename = "export.csv") {
  const safeName = String(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  return new Response("﻿" + csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeName}"`,
      "Cache-Control": "no-store",
    },
  });
}
