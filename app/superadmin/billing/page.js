"use client";

import { useState } from "react";
import { useAuthedData, PageHeader, Spinner, fmtUsd, fmtNum, BasisBadge } from "../_ui";

// Platform billing — verified Stripe actuals and plan-based estimates shown
// SEPARATELY, never conflated. The status banner makes it explicit when the
// actuals are live-verified, served stale from cache, or unavailable.
export default function BillingPage() {
  const [range, setRange] = useState("30d");
  const { data, loading, error } = useAuthedData(() => `/api/superadmin/billing?range=${range}`, [range]);

  const a = data?.actual;
  const est = data?.estimatedPlanBased;
  const prof = data?.estimatedProfit;
  const opex = data?.operatingExpenses;

  return (
    <div className="p-8">
      <PageHeader title="Platform Billing" subtitle="Verified Stripe actuals and plan-based estimates — shown separately" range={range} onRange={setRange} />

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <>
          {/* Verification status banner */}
          <div className={`mb-6 p-3 rounded-sm border text-sm flex flex-wrap items-center gap-2
            ${a.status === "verified" ? "bg-green-50 border-green-200 text-green-800"
              : a.status === "stale" ? "bg-amber-50 border-amber-200 text-amber-800"
              : "bg-gray-100 border-gray-300 text-gray-600"}`}>
            <span className="font-semibold uppercase text-xs tracking-wide">{a.status}</span>
            {a.verifiedAt && <span className="text-xs">Verified {new Date(a.verifiedAt).toLocaleString()}</span>}
            {a.note && <span className="text-xs italic">· {a.note}</span>}
          </div>

          {/* Verified actuals (Stripe) */}
          <h2 className="font-display text-sm text-gray-500 uppercase tracking-wide mb-3">Verified actuals (Stripe)</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-8">
            <Figure label="Verified MRR"   value={fmtUsd(a.verifiedMrrUsd)} basis={a.status === "verified" ? "measured" : "unavailable"} />
            <Figure label="ARR"            value={fmtUsd(a.arrUsd)}         basis={a.status === "verified" ? "measured" : "unavailable"} />
            <Figure label="Collected"      value={fmtUsd(a.collectedUsd)}   basis={a.status === "verified" ? "measured" : "unavailable"} sub="in range" />
            <Figure label="Outstanding"    value={fmtUsd(a.outstandingUsd)} basis={a.status === "verified" ? "measured" : "unavailable"} sub={`past-due ${fmtUsd(a.pastDueUsd)}`} />
            <Figure label="Fee revenue"    value={fmtUsd(a.feeRevenueUsd)}  basis={a.feeRevenueBasis === "actual" ? "measured" : a.feeRevenueBasis} sub="in range" />
          </div>

          {/* Estimated plan-based (separate) */}
          <h2 className="font-display text-sm text-gray-500 uppercase tracking-wide mb-3">Estimated plan-based <span className="normal-case text-gray-400">(assigned prices — not actuals)</span></h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-2">
            <Figure label="Est. MRR"       value={fmtUsd(est.mrrUsd)}             basis="estimated" />
            <Figure label="Est. ARR"       value={fmtUsd(est.arrUsd)}             basis="estimated" />
            <Figure label="Trial pipeline" value={fmtUsd(est.trialingPipelineUsd)} basis="estimated" />
            <Figure label="Excluded MRR"   value={fmtUsd(est.excludedMrrUsd)}     basis="unavailable" sub={`${fmtNum(est.excludedCount)} non-paying`} />
          </div>
          <p className="text-xs text-gray-400 italic mb-8">{est.note}</p>

          {/* Operating expenses + estimated profit */}
          <h2 className="font-display text-sm text-gray-500 uppercase tracking-wide mb-3">Operating expenses &amp; estimated profit</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-2">
            <Figure label="Operating expenses" value={fmtUsd(opex?.totalKnownUsd)} basis={opex?.hasUnavailable ? "unavailable" : "estimated"} sub={opex?.hasUnavailable ? "some costs unconfigured" : null} />
            <Figure label="Revenue (margin basis)" value={fmtUsd(prof.revenueUsd)} basis={prof.revenueSource === "verified_collected" ? "measured" : "estimated"} sub={prof.revenueSource === "verified_collected" ? "collected" : "plan-based"} />
            <Figure label="Est. profit"   value={fmtUsd(prof.profitUsd)}  basis="estimated" />
            <Figure label="Est. margin"   value={prof.marginPct == null ? "—" : `${prof.marginPct}%`} basis="estimated" />
          </div>
          <p className="text-xs text-gray-400 italic">{prof.note}</p>

          {a.counts && (
            <p className="text-xs text-gray-400 mt-6">
              {fmtNum(a.counts.activeSubscriptions)} active subs · {fmtNum(a.counts.pastDueSubscriptions)} past-due · {fmtNum(a.counts.paidInvoices)} paid invoices · {fmtNum(a.counts.openInvoices)} open invoices
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Figure({ label, value, basis, sub }) {
  return (
    <div className="bg-white border border-gray-200 rounded-sm p-4">
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] text-gray-400 uppercase tracking-wide">{label}</span>
        <BasisBadge basis={basis} />
      </div>
      <div className="text-xl font-semibold text-gray-800">{value}</div>
      {sub && <div className="text-[11px] text-gray-400 mt-0.5">{sub}</div>}
    </div>
  );
}
