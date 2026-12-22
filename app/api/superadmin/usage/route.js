import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { resolveRange } from "@/lib/dateRange";
import { toCsv, csvResponse } from "@/lib/csv";
import { logAdminAction } from "@/lib/auditLog";

const FIELDS = ["aiCalls", "aiTokensEst", "aiFallbackCalls", "smsSent", "emailsSent", "uploadsCount", "uploadBytes"];

// GET /api/superadmin/usage?range=90d[&format=csv]
// AI / email / SMS / upload usage, month by month, from the monthly
// _platformStats counters. Sub-month ranges are tagged estimated because the
// counters only have calendar-month granularity.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.USAGE_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const range = resolveRange(url.searchParams.get("range"), {
    start: url.searchParams.get("start"),
    end: url.searchParams.get("end"),
  });
  const wantCsv = url.searchParams.get("format") === "csv";

  try {
    const docs = await Promise.all(range.monthKeys.map((k) => adminDb.collection("_platformStats").doc(k).get()));
    const months = docs.map((doc, i) => {
      const d = doc.exists ? doc.data() : {};
      const row = { month: range.monthKeys[i] };
      for (const f of FIELDS) row[f] = Number(d[f]) || 0;
      row.uploadsMb = Math.round((row.uploadBytes || 0) / 1024 / 1024);
      return row;
    });
    const totals = { month: "TOTAL" };
    for (const f of FIELDS) totals[f] = months.reduce((s, m) => s + m[f], 0);
    totals.uploadsMb = Math.round((totals.uploadBytes || 0) / 1024 / 1024);

    if (wantCsv) {
      await logAdminAction({ action: "export.csv", actor: gate.admin, target: { report: "usage", range: range.key }, req });
      const cols = [{ key: "month", label: "Month" }, ...FIELDS.map((f) => ({ key: f, label: f })), { key: "uploadsMb", label: "uploadsMb" }];
      return csvResponse(toCsv([...months, totals], cols), `usage-${range.key}.csv`);
    }

    return Response.json({
      range: { key: range.key, label: range.label, monthsInRange: range.monthKeys.length },
      basis: range.wholeMonths ? "measured" : "estimated",
      note: range.wholeMonths ? null : "Usage counters are stored per calendar month; this sub-month range is approximated from the containing month(s).",
      months,
      totals,
    });
  } catch (err) {
    console.error("[superadmin/usage] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
