"use client";

import { useState } from "react";
import { useAuthedData, PageHeader, Spinner, BasisBadge, fmtNum, downloadCsv } from "../_ui";

const COLS = [
  { key: "aiCalls", label: "AI calls" },
  { key: "aiTokensEst", label: "AI tokens" },
  { key: "aiFallbackCalls", label: "AI fallback" },
  { key: "emailsAttempted", label: "Email att." },
  { key: "emailsSent", label: "Email sent" },
  { key: "emailsFailed", label: "Email fail" },
  { key: "smsAttempted", label: "SMS att." },
  { key: "smsSent", label: "SMS sent" },
  { key: "smsFailed", label: "SMS fail" },
  { key: "uploadsCount", label: "Uploads" },
  { key: "uploadsMb", label: "Upload MB" },
];

// Labels for the "not tracked in this range" notice.
const FIELD_LABELS = Object.fromEntries(COLS.map((c) => [c.key, c.label]));

export default function UsagePage() {
  const [range, setRange] = useState("90d");
  const { data, loading, error } = useAuthedData(() => `/api/superadmin/usage?range=${range}`, [range]);

  return (
    <div className="p-8">
      <PageHeader title="Usage" subtitle="AI, email, SMS and upload volume by month" range={range} onRange={setRange}>
        <button onClick={() => downloadCsv(`/api/superadmin/usage?range=${range}&format=csv`, `usage-${range}.csv`)}
          className="px-4 py-1.5 text-xs border border-gray-200 rounded-sm hover:border-[#3486cf]/40">Export CSV</button>
      </PageHeader>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <>
          <div className="flex items-center gap-2 mb-3">
            <BasisBadge basis={data.basis} />
            {data.note && <span className="text-xs text-gray-400 italic">{data.note}</span>}
          </div>
          {data.tracked && (() => {
            const untracked = Object.keys(FIELD_LABELS).filter((k) => data.tracked[k] === false);
            return untracked.length > 0 ? (
              <div className="mb-3 p-3 rounded-sm bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <strong>No data recorded</strong> for {untracked.map((k) => FIELD_LABELS[k]).join(", ")} in this
                range — these show 0 because the counter was never written for these months, not necessarily
                because usage was zero. Newly-added counters only populate going forward.
              </div>
            ) : null;
          })()}
          <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
                <th className="p-3">Month</th>{COLS.map((c) => <th key={c.key} className="p-3 text-right">{c.label}</th>)}
              </tr></thead>
              <tbody>
                {data.months.map((m) => (
                  <tr key={m.month} className="border-b border-gray-50">
                    <td className="p-3 text-gray-700">{m.month}</td>
                    {COLS.map((c) => <td key={c.key} className="p-3 text-right text-gray-600">{fmtNum(m[c.key])}</td>)}
                  </tr>
                ))}
                <tr className="bg-cream/50 font-semibold">
                  <td className="p-3">Total</td>
                  {COLS.map((c) => <td key={c.key} className="p-3 text-right text-[#3486cf]">{fmtNum(data.totals[c.key])}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
