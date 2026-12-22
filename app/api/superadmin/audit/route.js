import { isSuperAdminVerified, getSuperAdminCtx } from "@/lib/superadmin";
import { resolveRange } from "@/lib/dateRange";
import { listAuditLogs, logAdminAction } from "@/lib/auditLog";
import { toCsv, csvResponse } from "@/lib/csv";

// GET /api/superadmin/audit?range=30d[&action=&actor=&format=csv]
// Administrative audit trail of privileged platform-admin actions.
export async function GET(req) {
  if (!(await isSuperAdminVerified(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const range = resolveRange(url.searchParams.get("range"), {
    start: url.searchParams.get("start"),
    end: url.searchParams.get("end"),
  });
  const action = url.searchParams.get("action") || null;
  const actorEmail = url.searchParams.get("actor") || null;
  const wantCsv = url.searchParams.get("format") === "csv";

  const result = await listAuditLogs({
    limit: 500,
    startMs: range.start.getTime(),
    endMs: range.end.getTime(),
    action,
    actorEmail,
  });

  if (!result.ok) return Response.json({ error: result.error, rows: [] }, { status: 200 });

  const rows = result.rows.map((r) => ({
    id: r.id,
    at: r.at,
    action: r.action,
    actorEmail: r.actorEmail,
    actorUid: r.actorUid,
    ip: r.ip,
    target: r.target == null ? "" : JSON.stringify(r.target),
    details: r.details == null ? "" : JSON.stringify(r.details),
  }));

  if (wantCsv) {
    const ctx = await getSuperAdminCtx(req);
    await logAdminAction({ action: "export.csv", actor: ctx, target: { report: "audit", range: range.key }, req });
    return csvResponse(toCsv(rows, [
      { key: "at", label: "Time" }, { key: "action", label: "Action" },
      { key: "actorEmail", label: "Actor" }, { key: "actorUid", label: "Actor UID" },
      { key: "ip", label: "IP" }, { key: "target", label: "Target" }, { key: "details", label: "Details" },
    ]), `audit-${range.key}.csv`);
  }

  return Response.json({ range: { key: range.key, label: range.label }, rows });
}
