"use client";

import { useEffect, useMemo, useState } from "react";
import {
  authedFetch, useAuthedData, PageHeader, Spinner, fmtUsd, fmtNum, fmtBytes,
} from "../_ui";

const CLASS_OPTS = [
  { key: "", label: "All classes" },
  { key: "production", label: "Production" },
  { key: "internal", label: "Internal" },
  { key: "test", label: "Test" },
  { key: "demo", label: "Demo" },
  { key: "unclassified", label: "Unclassified" },
];
const CLASS_STYLE = {
  production:   "bg-green-50 text-green-700 border-green-200",
  internal:     "bg-blue-50 text-blue-700 border-blue-200",
  test:         "bg-amber-50 text-amber-700 border-amber-200",
  demo:         "bg-purple-50 text-purple-700 border-purple-200",
  unclassified: "bg-gray-100 text-gray-500 border-gray-300",
};
const STATE_STYLE = {
  active:    "text-gray-600",
  suspended: "text-amber-700",
  archived:  "text-red-600",
};
const PLAN_OPTS = ["", "solo", "studio", "pro", "scale"];

function Chip({ cls }) {
  return <span className={`inline-block px-1.5 py-0.5 rounded-sm text-[10px] uppercase tracking-wide border ${CLASS_STYLE[cls] || CLASS_STYLE.unclassified}`}>{cls}</span>;
}

export default function AccountsPage() {
  const [q, setQ] = useState("");
  const [qDebounced, setQDebounced] = useState("");
  const [classification, setClassification] = useState("");
  const [status, setStatus] = useState("");
  const [plan, setPlan] = useState("");
  const [sort, setSort] = useState("createdAt");
  const [dir, setDir] = useState("desc");
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const [isOwner, setIsOwner] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [detail, setDetail] = useState(null);         // { tenantId, data, loading }
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [dryRun, setDryRun] = useState(null);         // cohort dry-run result
  const [dryLoading, setDryLoading] = useState(false);
  const [purgeFor, setPurgeFor] = useState(null);     // row pending purge confirmation
  const [confirmText, setConfirmText] = useState("");

  useEffect(() => { const t = setTimeout(() => { setQDebounced(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { (async () => { try { const r = await authedFetch("/api/superadmin/me"); const j = await r.json(); setIsOwner(!!j?.isOwner); } catch {} })(); }, []);

  const qs = useMemo(() => {
    const p = new URLSearchParams({ sort, dir, page: String(page), pageSize: String(pageSize) });
    if (qDebounced) p.set("q", qDebounced);
    if (classification) p.set("classification", classification);
    if (status) p.set("status", status);
    if (plan) p.set("plan", plan);
    return p.toString();
  }, [qDebounced, classification, status, plan, sort, dir, page]);

  const { data, loading, error, reload } = useAuthedData(() => `/api/superadmin/accounts?${qs}`, [qs]);
  const rows = data?.rows || [];
  const summary = data?.summary;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;

  function flash(msg) { setToast(msg); setTimeout(() => setToast(null), 3500); }
  function toggle(id) { setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  function toggleAll() { setSelected((s) => s.size === rows.length ? new Set() : new Set(rows.map((r) => r.id))); }

  async function patchAccount(tenantId, body) {
    setBusy(true);
    try {
      const res = await authedFetch(`/api/superadmin/accounts/${tenantId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await res.json();
      if (!res.ok) { flash(j?.error || "Action failed"); return false; }
      flash("Done.");
      reload();
      if (detail?.tenantId === tenantId) openDetail(tenantId);
      return true;
    } finally { setBusy(false); }
  }

  async function bulk(op, extra = {}) {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      const res = await authedFetch("/api/superadmin/accounts/bulk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, tenantIds: [...selected], ...extra }),
      });
      const j = await res.json();
      if (!res.ok) { flash(j?.error || "Bulk action failed"); return; }
      flash(`${op}: ${j.succeeded} ok, ${j.failed} failed.`);
      setSelected(new Set());
      reload();
    } finally { setBusy(false); }
  }

  async function openDetail(tenantId) {
    setDetail({ tenantId, data: null, loading: true });
    try {
      const res = await authedFetch(`/api/superadmin/accounts/${tenantId}`);
      const j = await res.json();
      setDetail({ tenantId, data: j.account || null, loading: false, error: res.ok ? null : j?.error });
    } catch (e) { setDetail({ tenantId, data: null, loading: false, error: e.message }); }
  }

  async function runCohortDryRun(scope) {
    setDryLoading(true); setDryRun(null);
    try {
      const res = await authedFetch(`/api/superadmin/accounts/dry-run${scope ? `?scope=${scope}` : ""}`);
      const j = await res.json();
      if (!res.ok) { flash(j?.error || "Dry-run failed"); return; }
      setDryRun(j);
    } finally { setDryLoading(false); }
  }

  async function doPurge() {
    if (!purgeFor) return;
    setBusy(true);
    try {
      const res = await authedFetch("/api/superadmin/accounts/purge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: purgeFor.id, confirmation: confirmText }),
      });
      const j = await res.json();
      if (!res.ok) { flash(j?.error || "Purge refused"); return; }
      flash("Account purged.");
      setPurgeFor(null); setConfirmText("");
      reload();
    } finally { setBusy(false); }
  }

  return (
    <div className="p-8">
      <PageHeader title="Accounts" subtitle="Classify, triage and safely manage every tenant account">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name / email / slug…"
          className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm w-64 focus:border-[#3486cf]/50 outline-none" />
      </PageHeader>

      {toast && <div className="mb-4 p-3 rounded-sm bg-[#3486cf]/10 border border-[#3486cf]/30 text-sm text-[#3486cf]">{toast}</div>}
      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}

      {summary && (
        <div className="flex flex-wrap gap-2 mb-4 text-xs">
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">{summary.total} accounts</span>
          {Object.entries(summary.byClassification).map(([c, n]) => n > 0 && (
            <span key={c} className={`px-2 py-1 rounded-sm border ${CLASS_STYLE[c]}`}>{c}: {n}</span>
          ))}
          <span className="px-2 py-1 bg-green-50 border border-green-200 rounded-sm text-green-700">paying: {summary.paying}</span>
          <span className="px-2 py-1 bg-gray-100 border border-gray-300 rounded-sm">protected: {summary.protectedCount}</span>
          <span className="px-2 py-1 bg-red-50 border border-red-200 rounded-sm text-red-600">archived: {summary.archived}</span>
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">storage: {fmtBytes(summary.totalStorageBytes)}</span>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2 mb-4">
        <select value={classification} onChange={(e) => { setClassification(e.target.value); setPage(1); }} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          {CLASS_OPTS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="">All states</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="archived">Archived</option>
          <option value="trialing">Sub: trialing</option>
          <option value="past_due">Sub: past due</option>
          <option value="canceled">Sub: canceled</option>
        </select>
        <select value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          {PLAN_OPTS.map((p) => <option key={p} value={p}>{p || "All plans"}</option>)}
        </select>
        <select value={`${sort}:${dir}`} onChange={(e) => { const [s, d] = e.target.value.split(":"); setSort(s); setDir(d); }} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="createdAt:desc">Newest</option>
          <option value="createdAt:asc">Oldest</option>
          <option value="name:asc">Name A–Z</option>
          <option value="storage:desc">Storage ↓</option>
          <option value="revenue:desc">Revenue ↓</option>
        </select>
      </div>

      {/* Bulk bar */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-3 p-3 bg-[#3486cf]/5 border border-[#3486cf]/20 rounded-sm text-sm">
          <span className="font-medium">{selected.size} selected</span>
          <span className="text-gray-400">·</span>
          <span className="text-gray-500">Classify as:</span>
          {["production", "internal", "test", "demo"].map((c) => (
            <button key={c} disabled={busy} onClick={() => bulk("classify", { classification: c })}
              className={`px-2 py-1 rounded-sm border text-xs ${CLASS_STYLE[c]} disabled:opacity-50`}>{c}</button>
          ))}
          <span className="text-gray-400">·</span>
          <button disabled={busy} onClick={() => { if (confirm(`Archive ${selected.size} account(s)? This is reversible within 30 days.`)) bulk("archive"); }}
            className="px-2 py-1 rounded-sm border border-red-200 text-red-600 text-xs disabled:opacity-50">Archive</button>
          <button onClick={() => setSelected(new Set())} className="px-2 py-1 text-xs text-gray-400 hover:text-gray-600">Clear</button>
        </div>
      )}

      {loading ? <Spinner /> : (
        <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
              <th className="p-3 w-8"><input type="checkbox" checked={rows.length > 0 && selected.size === rows.length} onChange={toggleAll} /></th>
              <th className="p-3">Account</th>
              <th className="p-3">Class</th>
              <th className="p-3">State</th>
              <th className="p-3 text-right">Storage</th>
              <th className="p-3 text-right">Users</th>
              <th className="p-3 text-right">Est. rev</th>
              <th className="p-3 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-gray-50 hover:bg-cream/40">
                  <td className="p-3"><input type="checkbox" disabled={r.protected} checked={selected.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="p-3">
                    <button onClick={() => openDetail(r.id)} className="text-left">
                      <span className="text-gray-800 font-medium">{r.businessName || "(unnamed)"}</span>
                      {r.protected && <span className="ml-2 text-[10px] px-1 py-0.5 bg-gray-800 text-white rounded-sm">PROTECTED</span>}
                      {r.complimentary && <span className="ml-1 text-[10px] px-1 py-0.5 bg-blue-100 text-blue-700 rounded-sm">comp</span>}
                      <br /><span className="text-xs text-gray-400">{r.email || r.slug || r.id}</span>
                    </button>
                  </td>
                  <td className="p-3"><Chip cls={r.classification} /></td>
                  <td className={`p-3 text-xs ${STATE_STYLE[r.state] || ""}`}>{r.state}</td>
                  <td className="p-3 text-right text-gray-600">{fmtBytes(r.storageBytes)}<br /><span className="text-[10px] text-gray-400">{fmtUsd(r.storageMonthlyUsd)}/mo</span></td>
                  <td className="p-3 text-right text-gray-600">{fmtNum(r.userCount)}</td>
                  <td className="p-3 text-right text-gray-600">{r.estRevenueUsd ? fmtUsd(r.estRevenueUsd) : "—"}</td>
                  <td className="p-3 text-right whitespace-nowrap">
                    {r.state !== "archived"
                      ? <button disabled={r.protected || busy} onClick={() => { if (confirm("Archive this account? Reversible within 30 days.")) patchAccount(r.id, { action: "archive" }); }}
                          className="text-xs text-red-500 hover:underline disabled:opacity-30 disabled:no-underline">Archive</button>
                      : <button disabled={busy} onClick={() => patchAccount(r.id, { action: "restore" })} className="text-xs text-green-600 hover:underline">Restore</button>}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-gray-400">No accounts match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {data && totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 mt-4 text-sm">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 border border-gray-200 rounded-sm disabled:opacity-40">Prev</button>
          <span className="text-gray-500">Page {page} / {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border border-gray-200 rounded-sm disabled:opacity-40">Next</button>
        </div>
      )}

      {/* Owner-only: safe-cleanup dry-run */}
      {isOwner && (
        <div className="mt-10 border-t border-gray-200 pt-6">
          <h2 className="font-display text-lg text-[#3486cf] mb-1">Safe cleanup — dry run</h2>
          <p className="text-sm text-gray-500 mb-3">Read-only preview of what a permanent purge would remove. Nothing is deleted.</p>
          <div className="flex flex-wrap gap-2 mb-4">
            <button disabled={dryLoading} onClick={() => runCohortDryRun("")} className="px-3 py-1.5 text-sm bg-[#3486cf] text-white rounded-sm disabled:opacity-50">All non-protected</button>
            <button disabled={dryLoading} onClick={() => runCohortDryRun("test")} className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm disabled:opacity-50">Test only</button>
            <button disabled={dryLoading} onClick={() => runCohortDryRun("archived")} className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm disabled:opacity-50">Archived only</button>
          </div>
          {dryLoading && <Spinner />}
          {dryRun && (
            <div className="bg-white border border-gray-200 rounded-sm p-4">
              <div className="flex flex-wrap gap-4 text-sm mb-4">
                <div><span className="text-gray-400 text-xs block">Candidates</span>{dryRun.candidates}</div>
                <div><span className="text-gray-400 text-xs block">Purgeable now</span><span className="text-green-600">{dryRun.purgeable}</span></div>
                <div><span className="text-gray-400 text-xs block">Blocked</span><span className="text-amber-700">{dryRun.blocked}</span></div>
                <div><span className="text-gray-400 text-xs block">Storage reclaimable</span>{fmtBytes(dryRun.totalStorageBytes)}</div>
                <div><span className="text-gray-400 text-xs block">Est. monthly savings</span>{fmtUsd(dryRun.totalEstMonthlySavingsUsd)}</div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-gray-400 border-b border-gray-100">
                    <th className="p-2">Account</th><th className="p-2">Class</th><th className="p-2">State</th>
                    <th className="p-2 text-right">Storage</th><th className="p-2 text-right">Bookings</th>
                    <th className="p-2">Blockers</th><th className="p-2 text-right">Action</th>
                  </tr></thead>
                  <tbody>
                    {dryRun.perAccount.map((a) => (
                      <tr key={a.tenantId} className="border-b border-gray-50">
                        <td className="p-2">{a.businessName || a.tenantId}<br /><span className="text-gray-400">{a.email}</span></td>
                        <td className="p-2"><Chip cls={a.classification} /></td>
                        <td className="p-2">{a.state}</td>
                        <td className="p-2 text-right">{fmtBytes(a.storageBytes)}</td>
                        <td className="p-2 text-right">{fmtNum(a.bookingsCount)}</td>
                        <td className="p-2">{a.canPurge ? <span className="text-green-600">clear</span> : <span className="text-amber-700">{a.blockers.map((b) => b.code).join(", ")}</span>}</td>
                        <td className="p-2 text-right">
                          <button disabled={!a.canPurge} onClick={() => { setPurgeFor({ id: a.tenantId, businessName: a.businessName }); setConfirmText(""); }}
                            className="text-red-600 hover:underline disabled:opacity-30 disabled:no-underline">Purge…</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-gray-400 mt-3 italic">{dryRun.note}</p>
            </div>
          )}
        </div>
      )}

      {/* Detail drawer */}
      {detail && (
        <div className="fixed inset-0 bg-black/30 z-40 flex justify-end" onClick={() => setDetail(null)}>
          <div className="w-full max-w-md bg-white h-full overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4">
              <h3 className="font-display text-lg text-[#3486cf]">Account detail</h3>
              <button onClick={() => setDetail(null)} className="text-gray-400 hover:text-gray-600">✕</button>
            </div>
            {detail.loading ? <Spinner /> : detail.error ? <p className="text-red-600 text-sm">{detail.error}</p> : detail.data && (() => {
              const a = detail.data;
              return (
                <div className="space-y-4 text-sm">
                  <div>
                    <p className="text-gray-800 font-medium text-base">{a.businessName || "(unnamed)"}{a.protected && <span className="ml-2 text-[10px] px-1 py-0.5 bg-gray-800 text-white rounded-sm">PROTECTED</span>}</p>
                    <p className="text-gray-400 text-xs">{a.email} · {a.slug} · {a.id}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Chip cls={a.classification} />
                    <span className={`text-xs ${STATE_STYLE[a.state] || ""}`}>state: {a.state}</span>
                    {a.complimentary && <span className="text-[10px] px-1 py-0.5 bg-blue-100 text-blue-700 rounded-sm">complimentary</span>}
                    {a.paying && <span className="text-[10px] px-1 py-0.5 bg-green-100 text-green-700 rounded-sm">paying</span>}
                  </div>
                  <div className="grid grid-cols-2 gap-3 bg-cream/40 p-3 rounded-sm">
                    <div><span className="text-gray-400 text-xs block">Plan</span>{a.subscriptionPlan}</div>
                    <div><span className="text-gray-400 text-xs block">Sub status</span>{a.subscriptionStatus || "—"}</div>
                    <div><span className="text-gray-400 text-xs block">Storage</span>{fmtBytes(a.storage.totalBytes)} ({fmtUsd(a.storage.monthlyUsd)}/mo)</div>
                    <div><span className="text-gray-400 text-xs block">Est. revenue</span>{a.estRevenueUsd ? fmtUsd(a.estRevenueUsd) : "—"}</div>
                    <div><span className="text-gray-400 text-xs block">Users</span>{fmtNum(a.counts.users)}</div>
                    <div><span className="text-gray-400 text-xs block">Bookings</span>{fmtNum(a.counts.bookings)}</div>
                    <div><span className="text-gray-400 text-xs block">Galleries</span>{fmtNum(a.counts.galleries)}</div>
                    <div><span className="text-gray-400 text-xs block">Created</span>{a.createdAt ? new Date(a.createdAt).toLocaleDateString() : "—"}</div>
                  </div>

                  {!a.protected && (
                    <div className="space-y-3 border-t border-gray-100 pt-4">
                      <div>
                        <p className="text-xs text-gray-400 mb-1">Classification</p>
                        <div className="flex flex-wrap gap-1">
                          {["production", "internal", "test", "demo", "unclassified"].map((c) => (
                            <button key={c} disabled={busy || c === a.classification} onClick={() => patchAccount(a.id, { action: "classify", classification: c })}
                              className={`px-2 py-1 rounded-sm border text-xs ${CLASS_STYLE[c]} ${c === a.classification ? "ring-1 ring-offset-1 ring-[#3486cf]" : ""} disabled:opacity-50`}>{c}</button>
                          ))}
                        </div>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-gray-600">
                        <input type="checkbox" checked={a.complimentary} disabled={busy} onChange={(e) => patchAccount(a.id, { action: "classify", complimentary: e.target.checked })} />
                        Complimentary (excluded from paying revenue; infra cost still counted)
                      </label>
                      <div className="flex gap-2 pt-1">
                        {a.state !== "suspended" && <button disabled={busy} onClick={() => patchAccount(a.id, { action: "suspend" })} className="px-3 py-1.5 text-xs border border-amber-200 text-amber-700 rounded-sm">Suspend</button>}
                        {a.state !== "archived" && <button disabled={busy} onClick={() => { if (confirm("Archive? Reversible within 30 days.")) patchAccount(a.id, { action: "archive" }); }} className="px-3 py-1.5 text-xs border border-red-200 text-red-600 rounded-sm">Archive</button>}
                        {a.state !== "active" && <button disabled={busy} onClick={() => patchAccount(a.id, { action: "restore" })} className="px-3 py-1.5 text-xs border border-green-200 text-green-700 rounded-sm">Restore</button>}
                      </div>
                    </div>
                  )}
                  {a.protected && <p className="text-xs text-gray-500 border-t border-gray-100 pt-4">This account is permanently protected. Classification, state, and deletion are disabled.</p>}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Purge confirmation modal (owner) */}
      {purgeFor && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setPurgeFor(null)}>
          <div className="bg-white rounded-sm max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-lg text-red-600 mb-2">Permanently purge account</h3>
            <p className="text-sm text-gray-600 mb-4">
              This permanently deletes <strong>{purgeFor.businessName || purgeFor.id}</strong> — Firestore data, stored media, and tenant-exclusive logins.
              Financial, Stripe, and audit records are preserved. This cannot be undone and requires a fresh two-step verification.
            </p>
            <p className="text-xs text-gray-500 mb-1">Type <code className="bg-gray-100 px-1">DELETE {purgeFor.businessName || "ACCOUNT"}</code> to confirm:</p>
            <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} className="w-full px-3 py-2 text-sm border border-gray-300 rounded-sm mb-4" />
            <div className="flex justify-end gap-2">
              <button onClick={() => setPurgeFor(null)} className="px-4 py-1.5 text-sm border border-gray-200 rounded-sm">Cancel</button>
              <button disabled={busy || confirmText !== `DELETE ${purgeFor.businessName || "ACCOUNT"}`} onClick={doPurge}
                className="px-4 py-1.5 text-sm bg-red-600 text-white rounded-sm disabled:opacity-40">Purge permanently</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
