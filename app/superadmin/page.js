"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuthedData, PageHeader, Spinner, BasisBadge, fmtUsd, fmtNum, fmtBytes } from "./_ui";

function Stat({ label, value, sub, badge }) {
  return (
    <div className="bg-white rounded-sm border border-gray-200 p-5">
      <p className="text-xs text-gray-400 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-2xl font-bold font-display text-[#3486cf]">{value}</p>
      <div className="flex items-center gap-2 mt-1">
        {sub && <p className="text-xs text-gray-400">{sub}</p>}
        {badge && <BasisBadge basis={badge} />}
      </div>
    </div>
  );
}

function MiniStat({ label, value, sub }) {
  return (
    <div className="bg-white rounded-sm border border-gray-200 p-4">
      <p className="text-[11px] text-gray-400 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-xl font-bold font-display text-[#3486cf]">{value}</p>
      {sub && <p className="text-[11px] text-gray-400 mt-0.5">{sub}</p>}
    </div>
  );
}

export default function SuperadminDashboard() {
  const [range, setRange] = useState("30d");
  const { data, loading, error } = useAuthedData(() => `/api/superadmin/overview?range=${range}`, [range]);
  // People & content metrics (counts only; separate endpoint, FINANCE_VIEW cap).
  const { data: pm } = useAuthedData(() => `/api/superadmin/platform-metrics`, []);

  return (
    <div className="p-8">
      <PageHeader title="Platform Overview" subtitle="KyoriaOS business KPIs" range={range} onRange={setRange} />

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <Stat label="Total Accounts" value={fmtNum(data.accounts.total)}
              sub={`${data.accounts.active} active · ${data.accounts.trialing} trial`} />
            <Stat label="MRR" value={fmtUsd(data.revenue.mrr)}
              sub={data.revenue.trialingPipeline ? `+${fmtUsd(data.revenue.trialingPipeline)} trial pipeline` : null} />
            <Stat label={`Fee Revenue (${data.range.label})`} value={fmtUsd(data.revenue.feeRevenue)} badge={data.revenue.feeRevenueBasis} />
            <Stat label={`Bookings (${data.range.label})`} value={fmtNum(data.bookings.inRange)}
              sub={data.bookings.gmvCollected != null ? `${fmtUsd(data.bookings.gmvCollected)} collected` : null} />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <Stat label={`Operating Costs (${data.range.label})`} value={fmtUsd(data.costs.totalKnownUsd)}
              sub={data.costs.hasUnavailable ? "excludes unconfigured" : "all configured"} badge={data.costs.hasUnavailable ? "estimated" : undefined} />
            <Stat label={`Contribution Margin (${data.range.label})`} value={fmtUsd(data.margin.contributionMargin)} badge={data.margin.basis} />
            <Stat label="Storage Used" value={fmtBytes(data.storage.totalBytes)} />
            <Stat label={`Emails / SMS (${data.range.label})`} value={`${fmtNum(data.usage.emailsSent)} / ${fmtNum(data.usage.smsSent)}`} badge={data.usage.basis} />
          </div>

          {data.margin.note && (
            <p className="text-xs text-gray-400 mb-6 italic">{data.margin.note}</p>
          )}
          {data.bookings.scanTruncated && (
            <p className="text-xs text-amber-600 mb-6">Booking scan hit its cap — totals may be partial for this range.</p>
          )}

          <div className="bg-white rounded-sm border border-gray-200 p-5 mb-6">
            <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Accounts by plan</p>
            <div className="flex flex-wrap gap-4">
              {Object.keys(data.accounts.byPlan || {}).length === 0 && <span className="text-sm text-gray-400">No paid accounts.</span>}
              {Object.entries(data.accounts.byPlan || {}).map(([plan, amt]) => (
                <div key={plan} className="text-sm">
                  <span className="capitalize text-gray-600">{plan}</span>
                  <span className="ml-2 font-semibold text-[#3486cf]">{fmtUsd(amt)}/mo</span>
                </div>
              ))}
            </div>
          </div>

          {pm && (
            <div className="mb-6">
              <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Platform metrics — people &amp; content (counts only)</p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-3">
                <MiniStat label="Active Businesses" value={fmtNum(pm.businesses.activePhotographyBusinesses)}
                  sub={`${fmtNum(pm.businesses.payingBusinesses)} paying · ${fmtNum(pm.businesses.internalBusinesses)} internal`} />
                <MiniStat label="Test / Demo" value={`${fmtNum(pm.businesses.testBusinesses)} / ${fmtNum(pm.businesses.demoBusinesses)}`}
                  sub="excluded from paying/active" />
                <MiniStat label="Registered Agents" value={fmtNum(pm.agents.registeredAgents)}
                  sub={`${fmtNum(pm.agents.monthlyActiveAgents)} monthly active`} />
                <MiniStat label="Pending Invitations" value={fmtNum(pm.agents.pendingInvitations)}
                  sub={`${fmtNum(pm.agents.contactOnlyRecords)} contact-only`} />
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <MiniStat label="Registered Team Members" value={fmtNum(pm.team.registeredTeamMembers)} />
                <MiniStat label="Suspended Agents" value={fmtNum(pm.agents.suspendedAgents)} />
                <MiniStat label="Total Bookings" value={fmtNum(pm.content.totalBookings)} />
                <MiniStat label="Total Galleries" value={fmtNum(pm.content.totalGalleries)} />
              </div>
              {pm.note && <p className="text-[11px] text-gray-400 mt-2 italic">{pm.note}</p>}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <Link href="/superadmin/tenants" className="btn-primary px-6 py-2 text-sm inline-block">View Accounts →</Link>
            <Link href="/superadmin/economics" className="px-6 py-2 text-sm inline-block border border-gray-200 rounded-sm hover:border-[#3486cf]/40">Tenant Economics →</Link>
            <Link href="/superadmin/costs" className="px-6 py-2 text-sm inline-block border border-gray-200 rounded-sm hover:border-[#3486cf]/40">Operating Costs →</Link>
          </div>
        </>
      )}
    </div>
  );
}
