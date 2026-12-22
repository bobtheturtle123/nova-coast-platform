"use client";

import { useState } from "react";
import { useAuthedData, PageHeader, Spinner, fmtUsd, fmtNum, downloadCsv } from "../_ui";

export default function EconomicsPage() {
  const [range, setRange] = useState("30d");
  const { data, loading, error } = useAuthedData(() => `/api/superadmin/tenant-economics?range=${range}`, [range]);

  return (
    <div className="p-8">
      <PageHeader title="Tenant Economics" subtitle="Revenue, cost and estimated contribution margin per account" range={range} onRange={setRange}>
        <button onClick={() => downloadCsv(`/api/superadmin/tenant-economics?range=${range}&format=csv`, `tenant-economics-${range}.csv`)}
          className="px-4 py-1.5 text-xs border border-gray-200 rounded-sm hover:border-[#3486cf]/40">Export CSV</button>
      </PageHeader>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <>
          {data.note && <p className="text-xs text-gray-400 italic mb-3">{data.note}</p>}
          {data.scanError && <p className="text-xs text-amber-600 mb-3">Booking data unavailable: {data.scanError}. Fee revenue and margin omitted.</p>}
          <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-400 uppercase tracking-wide border-b border-gray-100">
                  <th className="p-3">Business</th>
                  <th className="p-3">Plan</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">MRR</th>
                  <th className="p-3 text-right">Sub. Rev.</th>
                  <th className="p-3 text-right">Bookings</th>
                  <th className="p-3 text-right">Fee Rev. (est)</th>
                  <th className="p-3 text-right">Storage</th>
                  <th className="p-3 text-right">Storage Cost</th>
                  <th className="p-3 text-right">Margin (est)</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.tenantId} className="border-b border-gray-50 hover:bg-cream/40">
                    <td className="p-3 font-medium text-gray-700">{r.businessName || <span className="text-gray-300">—</span>}</td>
                    <td className="p-3 capitalize text-gray-500">{r.plan}</td>
                    <td className="p-3 text-gray-500">{r.status}</td>
                    <td className="p-3 text-right">{fmtUsd(r.mrr)}</td>
                    <td className="p-3 text-right">{fmtUsd(r.subscriptionRevenueRange)}</td>
                    <td className="p-3 text-right">{fmtNum(r.bookingsInRange)}</td>
                    <td className="p-3 text-right">{fmtUsd(r.feeRevenueEst)}</td>
                    <td className="p-3 text-right text-gray-500">{r.storageGb} GB</td>
                    <td className="p-3 text-right">{fmtUsd(r.storageCostMeasured)}</td>
                    <td className={`p-3 text-right font-semibold ${r.contributionMarginEst < 0 ? "text-red-600" : "text-[#3486cf]"}`}>{fmtUsd(r.contributionMarginEst)}</td>
                  </tr>
                ))}
                {data.rows.length === 0 && <tr><td colSpan={10} className="p-6 text-center text-gray-400">No accounts.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
