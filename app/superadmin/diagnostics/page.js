"use client";

import { useAuthedData, Spinner, fmtBytes } from "../_ui";

function Section({ title, block, cols, render, empty }) {
  return (
    <div className="bg-white border border-gray-200 rounded-sm p-5 mb-5">
      <p className="text-sm font-semibold text-gray-700 mb-3">{title}</p>
      {!block ? <p className="text-xs text-gray-400">Loading…</p>
        : !block.ok ? <p className="text-xs text-amber-600">Unavailable: {block.error}</p>
        : block.items.length === 0 ? <p className="text-xs text-gray-400">{empty || "Nothing to report."}</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
                {cols.map((c) => <th key={c} className="py-2 pr-4">{c}</th>)}
              </tr></thead>
              <tbody>{block.items.map((it, i) => <tr key={it.id || i} className="border-b border-gray-50">{render(it)}</tr>)}</tbody>
            </table>
          </div>
        )}
    </div>
  );
}

const td = "py-2 pr-4 text-gray-600";

export default function DiagnosticsPage() {
  const { data, loading, error } = useAuthedData(() => `/api/superadmin/diagnostics`, []);

  return (
    <div className="p-8">
      <h1 className="font-display text-2xl text-[#3486cf] mb-1">Diagnostics</h1>
      <p className="text-gray-500 text-sm mb-6">Payment, webhook, notification and storage health.</p>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <>
          <Section title="Critical payment / notification alerts" block={data.criticalAlerts}
            cols={["Time", "Type", "Tenant", "Booking", "Message"]} empty="No critical alerts."
            render={(a) => (<>
              <td className={td}>{a.at ? new Date(a.at).toLocaleString() : "—"}</td>
              <td className={td}>{a.type}</td><td className={td}>{a.tenantId || "—"}</td>
              <td className={td}>{a.bookingId || "—"}</td><td className={td}>{a.message}</td>
            </>)} />

          <Section title="Stale unpaid bookings (>24h in pending_payment)" block={data.stalePendingPayments}
            cols={["Booking", "Tenant", "Created", "Age (h)", "PaymentIntent"]} empty="No stuck payments."
            render={(b) => (<>
              <td className={td}>{b.bookingId}</td><td className={td}>{b.tenantId || "—"}</td>
              <td className={td}>{b.createdAt ? new Date(b.createdAt).toLocaleString() : "—"}</td>
              <td className={td}>{b.ageHours}</td><td className={td}>{b.stripePaymentIntentId || "—"}</td>
            </>)} />

          <Section title="Delinquent / canceled accounts" block={data.delinquentTenants}
            cols={["Business", "Status", "Email"]} empty="All accounts in good standing."
            render={(t) => (<>
              <td className={td}>{t.businessName || t.id}</td><td className={td}>{t.status}</td><td className={td}>{t.email || "—"}</td>
            </>)} />

          <Section title="Storage alerts" block={data.storageAlerts}
            cols={["Time", "Tenant", "Level", "Usage", "Message"]} empty="No storage alerts."
            render={(s) => (<>
              <td className={td}>{s.at ? new Date(s.at).toLocaleString() : "—"}</td>
              <td className={td}>{s.tenantId || "—"}</td><td className={td}>{s.level}</td>
              <td className={td}>{fmtBytes(s.bytes)}</td><td className={td}>{s.message}</td>
            </>)} />
        </>
      )}
    </div>
  );
}
