"use client";

import { useState } from "react";
import { useAuthedData, PageHeader, Spinner, downloadCsv } from "../_ui";

export default function AuditPage() {
  const [range, setRange] = useState("30d");
  const { data, loading, error } = useAuthedData(() => `/api/superadmin/audit?range=${range}`, [range]);

  return (
    <div className="p-8">
      <PageHeader title="Audit Log" subtitle="Administrative actions on the platform" range={range} onRange={setRange}>
        <button onClick={() => downloadCsv(`/api/superadmin/audit?range=${range}&format=csv`, `audit-${range}.csv`)}
          className="px-4 py-1.5 text-xs border border-gray-200 rounded-sm hover:border-[#3486cf]/40">Export CSV</button>
      </PageHeader>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
              <th className="p-3">Time</th><th className="p-3">Action</th><th className="p-3">Actor</th><th className="p-3">Target</th><th className="p-3">Details</th>
            </tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-b border-gray-50 align-top">
                  <td className="p-3 text-gray-500 whitespace-nowrap">{r.at ? new Date(r.at).toLocaleString() : "—"}</td>
                  <td className="p-3 font-medium text-gray-700">{r.action}</td>
                  <td className="p-3 text-gray-500">{r.actorEmail || r.actorUid || "—"}</td>
                  <td className="p-3 text-gray-500 max-w-[220px] truncate" title={r.target ? JSON.stringify(r.target) : ""}>{r.target ? JSON.stringify(r.target) : "—"}</td>
                  <td className="p-3 text-gray-400 max-w-[320px] truncate" title={r.details ? JSON.stringify(r.details) : ""}>{r.details ? JSON.stringify(r.details) : "—"}</td>
                </tr>
              ))}
              {data.rows.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-gray-400">No audit entries in this range.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
