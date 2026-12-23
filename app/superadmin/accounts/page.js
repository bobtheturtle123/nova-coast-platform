"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  authedFetch, useAuthedData, PageHeader, Spinner, fmtUsd, fmtNum, fmtBytes,
} from "../_ui";

// ─── Read-only Support Mode launcher ──────────────────────────────────────────
// Mints a 15-minute, read-only support session for ONE business or ONE agent and
// opens the viewer. Minting is Platform Owner + FRESH 2FA only; when the server
// says a fresh second factor is required, this falls back to an inline email-code
// step (reusing /api/superadmin/2fa/{send,verify}) and retries once. No data is
// changed, no email to the viewed user, no credentials — see lib/supportSession.js.
function SupportModeButton({ mode, tenantId, agentEmail, label, className }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [verify, setVerify] = useState(false); // inline fresh-2FA step open?
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");

  async function mint() {
    setBusy(true); setMsg("");
    try {
      const res = await authedFetch("/api/superadmin/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, tenantId, agentEmail }),
      });
      const j = await res.json();
      if (res.ok && j.ok) { router.push("/superadmin/support"); return; }
      if (res.status === 401 && j.freshRequired) { setVerify(true); setMsg("A fresh verification is required to start Support Mode."); return; }
      setMsg(j?.error || "Could not start Support Mode.");
    } catch (e) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  async function sendCode() {
    setBusy(true); setMsg("");
    try {
      const res = await authedFetch("/api/superadmin/2fa/send", { method: "POST" });
      const j = await res.json();
      if (res.ok) { setSent(true); setMsg(`Code sent to ${j.sentTo || "your email"}.`); }
      else setMsg(j?.error || "Could not send the code.");
    } catch (e) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  async function confirmCode() {
    setBusy(true); setMsg("");
    try {
      const res = await authedFetch("/api/superadmin/2fa/verify", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }),
      });
      const j = await res.json();
      if (!res.ok) { setMsg(j?.error || "Incorrect code."); return; }
      setVerify(false); setSent(false); setCode("");
      await mint(); // retry now that 2FA is fresh
    } catch (e) { setMsg(e.message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <button onClick={(e) => { e.stopPropagation(); mint(); }} disabled={busy}
        className={className || "text-xs text-[#3486cf] hover:underline disabled:opacity-40"}>
        {busy ? "…" : label}
      </button>
      {verify && (
        <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4" onClick={(e) => { e.stopPropagation(); setVerify(false); }}>
          <div className="bg-white rounded-xl max-w-sm w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-lg text-[#3486cf] mb-1">Verify to enter Support Mode</h3>
            <p className="text-sm text-gray-500 mb-4">Support Mode needs a fresh second step. We&apos;ll email a 6-digit code.</p>
            {!sent ? (
              <button onClick={sendCode} disabled={busy} className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-[#3486cf] hover:opacity-90 disabled:opacity-60">
                {busy ? "Sending…" : "Email me a code"}
              </button>
            ) : (
              <>
                <input inputMode="numeric" maxLength={6} value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000"
                  className="w-full text-center tracking-[8px] text-2xl font-bold border border-gray-200 rounded-xl py-3 mb-3 outline-none focus:border-[#3486cf]" />
                <button onClick={confirmCode} disabled={busy || code.length !== 6}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-[#3486cf] hover:opacity-90 disabled:opacity-60">
                  {busy ? "Verifying…" : "Verify & enter"}
                </button>
                <button onClick={sendCode} disabled={busy} className="w-full mt-2 text-xs text-gray-400 hover:text-gray-600">Resend code</button>
              </>
            )}
            {msg && <p className="text-xs text-gray-500 mt-3 text-center">{msg}</p>}
            <button onClick={() => setVerify(false)} className="w-full mt-3 text-xs text-gray-400 hover:text-gray-600">Cancel</button>
          </div>
        </div>
      )}
      {msg && !verify && <span className="block text-[11px] text-amber-600 mt-1">{msg}</span>}
    </>
  );
}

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

function BusinessesTab() {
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
                    {isOwner && <><SupportModeButton mode="business" tenantId={r.id} label="View" /><span className="text-gray-200 mx-2">|</span></>}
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

// ─────────────────────────────────────────────────────────────────────────────
// Account Directory — four-tab workspace (Part 1). The Businesses tab above is
// the entire original page, unchanged. The three directories below are new and
// strictly read-only in Phase 1.
// ─────────────────────────────────────────────────────────────────────────────

const PORTAL_STYLE = {
  registered:   "bg-green-50 text-green-700 border-green-200",
  invited:      "bg-amber-50 text-amber-700 border-amber-200",
  contact_only: "bg-gray-100 text-gray-500 border-gray-300",
  active:       "bg-green-50 text-green-700 border-green-200",
  inactive:     "bg-gray-100 text-gray-500 border-gray-300",
  suspended:    "bg-red-50 text-red-600 border-red-200",
};
const PORTAL_LABEL = {
  registered: "Registered", invited: "Invited", contact_only: "Contact only",
  active: "Active", inactive: "Inactive", suspended: "Suspended",
};
function PortalChip({ status }) {
  if (!status) return <span className="text-gray-300 text-xs">—</span>;
  return <span className={`inline-block px-1.5 py-0.5 rounded-sm text-[10px] uppercase tracking-wide border ${PORTAL_STYLE[status] || PORTAL_STYLE.contact_only}`}>{PORTAL_LABEL[status] || status}</span>;
}
function fmtDate(iso) { return iso ? new Date(iso).toLocaleDateString() : "—"; }
function fmtDateTime(iso) { return iso ? new Date(iso).toLocaleString() : "—"; }

// Client-side CSV export (endpoints return JSON; no server CSV route needed).
function exportCsv(filename, headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map((h) => esc(h.label)).join(",")];
  for (const r of rows) lines.push(headers.map((h) => esc(h.get(r))).join(","));
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(a.href);
}

const DIR_TABS = [
  { key: "businesses", label: "Businesses" },
  { key: "agents", label: "Agents · Client Portals" },
  { key: "team", label: "Team Members" },
  { key: "users", label: "All Users" },
];

export default function AccountsPage() {
  const [tab, setTab] = useState("businesses");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && DIR_TABS.some((x) => x.key === t)) setTab(t);
  }, []);
  function go(k) {
    setTab(k);
    const u = new URL(window.location.href);
    u.searchParams.set("tab", k);
    window.history.replaceState(null, "", u.toString());
  }
  return (
    <div>
      <div className="px-8 pt-6 flex gap-1 border-b border-gray-200 bg-white/50 overflow-x-auto">
        {DIR_TABS.map((t) => (
          <button key={t.key} onClick={() => go(t.key)}
            className={`px-4 py-2 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${tab === t.key ? "border-[#3486cf] text-[#3486cf] font-medium" : "border-transparent text-gray-500 hover:text-gray-700"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "businesses" && <BusinessesTab />}
      {tab === "agents" && <AgentsTab />}
      {tab === "team" && <TeamTab />}
      {tab === "users" && <UsersTab />}
    </div>
  );
}

// Phase-2 actions are designed but not built; shown disabled so the layout is final.
const PHASE2_ACTIONS = [
  "Resend invitation", "Send password reset", "Suspend / reactivate",
  "Revoke sessions", "Review auth activity", "Identify duplicates",
];

function AgentsTab() {
  const [q, setQ] = useState("");
  const [qd, setQd] = useState("");
  const [status, setStatus] = useState("");
  const [verified, setVerified] = useState("");
  const [sort, setSort] = useState("registeredAt:desc");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState(null); // { email, data, loading, error }
  const [isOwner, setIsOwner] = useState(false);
  const pageSize = 50;

  useEffect(() => { const t = setTimeout(() => { setQd(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { (async () => { try { const r = await authedFetch("/api/superadmin/me"); const j = await r.json(); setIsOwner(!!j?.isOwner); } catch {} })(); }, []);

  const qs = useMemo(() => {
    const [s, d] = sort.split(":");
    const p = new URLSearchParams({ sort: s, dir: d, page: String(page), pageSize: String(pageSize) });
    if (qd) p.set("q", qd);
    if (status) p.set("status", status);
    if (verified) p.set("verified", verified);
    return p.toString();
  }, [qd, status, verified, sort, page]);

  const { data, loading, error } = useAuthedData(() => `/api/superadmin/agents?${qs}`, [qs]);
  const rows = data?.rows || [];
  const summary = data?.summary;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;

  async function openAgent(email) {
    setDetail({ email, data: null, loading: true });
    try {
      const res = await authedFetch(`/api/superadmin/agents/${encodeURIComponent(email)}`);
      const j = await res.json();
      setDetail({ email, data: res.ok ? j : null, loading: false, error: res.ok ? null : j?.error });
    } catch (e) { setDetail({ email, data: null, loading: false, error: e.message }); }
  }

  function doExport() {
    exportCsv("agents.csv", [
      { label: "Full name", get: (r) => r.fullName },
      { label: "Email", get: (r) => r.email },
      { label: "Phone", get: (r) => r.phone },
      { label: "Brokerage", get: (r) => r.brokerage },
      { label: "Businesses", get: (r) => (r.businesses || []).map((b) => b.businessName || b.tenantId).join(" | ") },
      { label: "Portal status", get: (r) => r.portalStatus },
      { label: "Customer status", get: (r) => r.customerStatus },
      { label: "Email verified", get: (r) => (r.emailVerified === null ? "" : r.emailVerified ? "yes" : "no") },
      { label: "Registered", get: (r) => fmtDate(r.registeredAt) },
      { label: "Last login", get: (r) => fmtDateTime(r.lastLoginAt) },
      { label: "Bookings", get: (r) => r.bookingCount },
      { label: "Galleries", get: (r) => r.galleryCount },
      { label: "Account status", get: (r) => r.accountStatus || "" },
    ], rows);
  }

  return (
    <div className="p-8">
      <PageHeader title="Agents · Client Portals" subtitle="Every real-estate agent across all tenants — registered portal accounts separated from invitations and plain contacts">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name / email / brokerage…"
          className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm w-64 focus:border-[#3486cf]/50 outline-none" />
      </PageHeader>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}

      {summary && (
        <div className="flex flex-wrap gap-2 mb-4 text-xs">
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">{summary.total} identities</span>
          <span className="px-2 py-1 rounded-sm border bg-green-50 text-green-700 border-green-200">registered: {summary.registered}</span>
          <span className="px-2 py-1 rounded-sm border bg-amber-50 text-amber-700 border-amber-200">invited: {summary.invited}</span>
          <span className="px-2 py-1 rounded-sm border bg-gray-100 text-gray-500 border-gray-300">contact-only: {summary.contactOnly}</span>
          <span className="px-2 py-1 rounded-sm border bg-blue-50 text-blue-700 border-blue-200">monthly-active: {summary.monthlyActive}</span>
          {summary.suspended > 0 && <span className="px-2 py-1 rounded-sm border bg-red-50 text-red-600 border-red-200">suspended: {summary.suspended}</span>}
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="">All portal statuses</option>
          <option value="registered">Registered</option>
          <option value="invited">Invited</option>
          <option value="contact_only">Contact only</option>
        </select>
        <select value={verified} onChange={(e) => { setVerified(e.target.value); setPage(1); }} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="">Any verification</option>
          <option value="yes">Email verified</option>
          <option value="no">Not verified</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="registeredAt:desc">Newest registered</option>
          <option value="registeredAt:asc">Oldest registered</option>
          <option value="lastLogin:desc">Last login ↓</option>
          <option value="name:asc">Name A–Z</option>
          <option value="bookings:desc">Bookings ↓</option>
          <option value="galleries:desc">Galleries ↓</option>
        </select>
        <button onClick={doExport} disabled={!rows.length} className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm disabled:opacity-40">Export CSV</button>
      </div>

      {loading ? <Spinner /> : (
        <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
              <th className="p-3">Agent</th>
              <th className="p-3">Brokerage</th>
              <th className="p-3">Businesses</th>
              <th className="p-3">Portal</th>
              <th className="p-3">Verified</th>
              <th className="p-3">Registered</th>
              <th className="p-3">Last login</th>
              <th className="p-3 text-right">Bookings</th>
              <th className="p-3 text-right">Galleries</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.email} className="border-b border-gray-50 hover:bg-cream/40 cursor-pointer" onClick={() => openAgent(r.email)}>
                  <td className="p-3">
                    <span className="text-gray-800 font-medium">{r.fullName || "(no name)"}</span>
                    <br /><span className="text-xs text-gray-400">{r.email}</span>
                    {r.phone && <><br /><span className="text-[11px] text-gray-400">{r.phone}</span></>}
                  </td>
                  <td className="p-3 text-gray-600 text-xs">{r.brokerage || "—"}</td>
                  <td className="p-3 text-xs text-gray-600">
                    {(r.businesses || []).slice(0, 2).map((b) => b.businessName || b.tenantId).join(", ")}
                    {r.businessCount > 2 && <span className="text-gray-400"> +{r.businessCount - 2}</span>}
                  </td>
                  <td className="p-3"><PortalChip status={r.portalStatus} />{r.customerStatus && r.customerStatus !== r.portalStatus && <><br /><PortalChip status={r.customerStatus} /></>}</td>
                  <td className="p-3 text-xs">{r.emailVerified === null ? <span className="text-gray-300">—</span> : r.emailVerified ? <span className="text-green-600">✓</span> : <span className="text-amber-600">✗</span>}</td>
                  <td className="p-3 text-xs text-gray-500">{fmtDate(r.registeredAt)}</td>
                  <td className="p-3 text-xs text-gray-500">{r.lastLoginAt ? fmtDate(r.lastLoginAt) : "—"}</td>
                  <td className="p-3 text-right text-gray-600">{fmtNum(r.bookingCount)}</td>
                  <td className="p-3 text-right text-gray-600">{fmtNum(r.galleryCount)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-gray-400">No agents match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {data?.note && <p className="text-[11px] text-gray-400 mt-3 italic">{data.note}</p>}

      {data && totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 mt-4 text-sm">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 border border-gray-200 rounded-sm disabled:opacity-40">Prev</button>
          <span className="text-gray-500">Page {page} / {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border border-gray-200 rounded-sm disabled:opacity-40">Next</button>
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 bg-black/30 z-40 flex justify-end" onClick={() => setDetail(null)}>
          <div className="w-full max-w-md bg-white h-full overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4">
              <h3 className="font-display text-lg text-[#3486cf]">Agent detail</h3>
              <button onClick={() => setDetail(null)} className="text-gray-400 hover:text-gray-600">✕</button>
            </div>
            {detail.loading ? <Spinner /> : detail.error ? <p className="text-red-600 text-sm">{detail.error}</p> : detail.data && (() => {
              const a = detail.data;
              return (
                <div className="space-y-4 text-sm">
                  <div>
                    <p className="text-gray-800 font-medium text-base">{a.profile?.fullName || "(no name)"}</p>
                    <p className="text-gray-400 text-xs">{a.email}</p>
                    {a.profile?.phone && <p className="text-gray-400 text-xs">{a.profile.phone}</p>}
                    {a.profile?.brokerage && <p className="text-gray-400 text-xs">{a.profile.brokerage}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <PortalChip status={a.portalStatus} />
                    {a.customerStatus && a.customerStatus !== a.portalStatus && <PortalChip status={a.customerStatus} />}
                  </div>

                  <div className="grid grid-cols-2 gap-3 bg-cream/40 p-3 rounded-sm">
                    <div><span className="text-gray-400 text-xs block">Auth account</span>{a.auth?.exists ? "Yes" : "No"}</div>
                    <div><span className="text-gray-400 text-xs block">Email verified</span>{a.auth?.exists ? (a.auth.emailVerified ? "Yes" : "No") : "—"}</div>
                    <div><span className="text-gray-400 text-xs block">Account status</span>{a.auth?.exists ? a.auth.accountStatus : "—"}</div>
                    <div><span className="text-gray-400 text-xs block">Last login</span>{a.auth?.lastLoginAt ? fmtDate(a.auth.lastLoginAt) : "—"}</div>
                    <div><span className="text-gray-400 text-xs block">Businesses</span>{fmtNum(a.businessCount)}</div>
                    <div><span className="text-gray-400 text-xs block">Auth created</span>{a.auth?.creationAt ? fmtDate(a.auth.creationAt) : "—"}</div>
                    <div><span className="text-gray-400 text-xs block">Bookings</span>{fmtNum(a.bookingCount)}</div>
                    <div><span className="text-gray-400 text-xs block">Galleries</span>{fmtNum(a.galleryCount)}</div>
                  </div>

                  <div className="border-t border-gray-100 pt-3">
                    <p className="text-xs text-gray-400 mb-2">Tenant associations</p>
                    <div className="space-y-2">
                      {a.associations.map((as) => (
                        <div key={as.tenantId} className="flex items-center justify-between text-xs bg-white border border-gray-100 rounded-sm p-2">
                          <div><span className="text-gray-700">{as.businessName}</span><br /><span className="text-gray-400">{fmtNum(as.bookingCount)} bookings · {fmtNum(as.galleryCount)} galleries</span></div>
                          <div className="flex items-center gap-2">
                            <PortalChip status={as.portalStatus} />
                            {isOwner && <SupportModeButton mode="agent" tenantId={as.tenantId} agentEmail={a.email} label="View read-only" />}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {a.invitationHistory?.length > 0 && (
                    <div className="border-t border-gray-100 pt-3">
                      <p className="text-xs text-gray-400 mb-2">Invitation history</p>
                      <div className="space-y-1 text-xs">
                        {a.invitationHistory.map((h, i) => (
                          <div key={i} className="flex justify-between text-gray-600">
                            <span>{h.businessName}</span>
                            <span className="text-gray-400">{fmtDate(h.invitedAt)} · {h.accepted ? "accepted" : "pending"}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {a.recentActivity?.length > 0 && (
                    <div className="border-t border-gray-100 pt-3">
                      <p className="text-xs text-gray-400 mb-2">Recent activity</p>
                      <div className="space-y-1 text-xs">
                        {a.recentActivity.slice(0, 12).map((ev, i) => (
                          <div key={i} className="flex justify-between text-gray-600">
                            <span>{ev.type === "booking" ? "📅" : "🖼️"} {ev.address || ev.title || ev.type} <span className="text-gray-400">· {ev.businessName}</span></span>
                            <span className="text-gray-400">{fmtDate(ev.at)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="border-t border-gray-100 pt-4">
                    <p className="text-xs text-gray-400 mb-2">Administrative actions</p>
                    <div className="flex flex-wrap gap-1.5">
                      {PHASE2_ACTIONS.map((label) => (
                        <button key={label} disabled title="Coming soon (Phase 2)"
                          className="px-2 py-1 rounded-sm border border-gray-200 text-xs text-gray-400 cursor-not-allowed">{label}</button>
                      ))}
                    </div>
                    <p className="text-[11px] text-gray-400 mt-2 italic">Gated, audited write-actions are designed and will be enabled in Phase 2. The read-only Support Mode viewer is live — use &ldquo;View read-only&rdquo; on a business association above.</p>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}

function TeamTab() {
  const [q, setQ] = useState("");
  const [qd, setQd] = useState("");
  const [sort, setSort] = useState("name:asc");
  useEffect(() => { const t = setTimeout(() => setQd(q), 300); return () => clearTimeout(t); }, [q]);

  const qs = useMemo(() => {
    const [s, d] = sort.split(":");
    const p = new URLSearchParams({ sort: s, dir: d });
    if (qd) p.set("q", qd);
    return p.toString();
  }, [qd, sort]);

  const { data, loading, error } = useAuthedData(() => `/api/superadmin/team?${qs}`, [qs]);
  const rows = data?.rows || [];
  const summary = data?.summary;

  return (
    <div className="p-8">
      <PageHeader title="Team Members" subtitle="Every photographer's team members across all tenants, deduped by email">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name / email…"
          className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm w-64 focus:border-[#3486cf]/50 outline-none" />
      </PageHeader>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}

      {summary && (
        <div className="flex flex-wrap gap-2 mb-4 text-xs">
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">{summary.total} members</span>
          <span className="px-2 py-1 rounded-sm border bg-green-50 text-green-700 border-green-200">registered: {summary.registered}</span>
          {summary.suspended > 0 && <span className="px-2 py-1 rounded-sm border bg-red-50 text-red-600 border-red-200">suspended: {summary.suspended}</span>}
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        <select value={sort} onChange={(e) => setSort(e.target.value)} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="name:asc">Name A–Z</option>
          <option value="email:asc">Email A–Z</option>
          <option value="lastLogin:desc">Last login ↓</option>
        </select>
      </div>

      {loading ? <Spinner /> : (
        <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
              <th className="p-3">Member</th>
              <th className="p-3">Roles</th>
              <th className="p-3">Businesses</th>
              <th className="p-3">Verified</th>
              <th className="p-3">Last login</th>
              <th className="p-3">Status</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.email} className="border-b border-gray-50 hover:bg-cream/40">
                  <td className="p-3"><span className="text-gray-800 font-medium">{r.name || "(no name)"}</span><br /><span className="text-xs text-gray-400">{r.email}</span></td>
                  <td className="p-3 text-xs text-gray-600">{(r.roles || []).join(", ") || "—"}</td>
                  <td className="p-3 text-xs text-gray-600">
                    {(r.businesses || []).slice(0, 2).map((b) => b.businessName || b.tenantId).join(", ")}
                    {r.businessCount > 2 && <span className="text-gray-400"> +{r.businessCount - 2}</span>}
                  </td>
                  <td className="p-3 text-xs">{r.emailVerified === null ? <span className="text-gray-300">—</span> : r.emailVerified ? <span className="text-green-600">✓</span> : <span className="text-amber-600">✗</span>}</td>
                  <td className="p-3 text-xs text-gray-500">{r.lastLoginAt ? fmtDate(r.lastLoginAt) : "—"}</td>
                  <td className="p-3"><PortalChip status={r.accountStatus} /></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-gray-400">No team members match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function UsersTab() {
  const [q, setQ] = useState("");
  const [qd, setQd] = useState("");
  const [role, setRole] = useState("");
  const [sort, setSort] = useState("email:asc");
  useEffect(() => { const t = setTimeout(() => setQd(q), 300); return () => clearTimeout(t); }, [q]);

  const qs = useMemo(() => {
    const [s, d] = sort.split(":");
    const p = new URLSearchParams({ sort: s, dir: d });
    if (qd) p.set("q", qd);
    if (role) p.set("role", role);
    return p.toString();
  }, [qd, role, sort]);

  const { data, loading, error } = useAuthedData(() => `/api/superadmin/users?${qs}`, [qs]);
  const rows = data?.rows || [];
  const summary = data?.summary;

  function doExport() {
    exportCsv("users.csv", [
      { label: "Name", get: (r) => r.name },
      { label: "Email", get: (r) => r.email },
      { label: "Roles", get: (r) => (r.roles || []).join(" | ") },
      { label: "Tenants", get: (r) => (r.tenants || []).map((t) => t.businessName || t.tenantId).join(" | ") },
      { label: "Email verified", get: (r) => (r.emailVerified === null ? "" : r.emailVerified ? "yes" : "no") },
      { label: "Last login", get: (r) => fmtDateTime(r.lastLoginAt) },
      { label: "Account status", get: (r) => r.accountStatus || "" },
    ], rows);
  }

  return (
    <div className="p-8">
      <PageHeader title="All Users" subtitle="Unified identity list — owners, team members and registered agents, one row per person">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name / email…"
          className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm w-64 focus:border-[#3486cf]/50 outline-none" />
      </PageHeader>

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}

      {summary && (
        <div className="flex flex-wrap gap-2 mb-4 text-xs">
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">{summary.total} people</span>
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">owners: {summary.owners}</span>
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">team: {summary.teamMembers}</span>
          <span className="px-2 py-1 bg-white border border-gray-200 rounded-sm">agents: {summary.agents}</span>
          <span className="px-2 py-1 rounded-sm border bg-green-50 text-green-700 border-green-200">registered: {summary.registered}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        <select value={role} onChange={(e) => setRole(e.target.value)} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="">All roles</option>
          <option value="owner">Owners</option>
          <option value="team">Team members</option>
          <option value="agent">Agents</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} className="px-2 py-1.5 text-sm border border-gray-200 rounded-sm">
          <option value="email:asc">Email A–Z</option>
          <option value="name:asc">Name A–Z</option>
          <option value="lastLogin:desc">Last login ↓</option>
        </select>
        <button onClick={doExport} disabled={!rows.length} className="px-3 py-1.5 text-sm border border-gray-200 rounded-sm disabled:opacity-40">Export CSV</button>
      </div>

      {loading ? <Spinner /> : (
        <div className="overflow-x-auto bg-white border border-gray-200 rounded-sm">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
              <th className="p-3">Person</th>
              <th className="p-3">Roles</th>
              <th className="p-3">Tenants</th>
              <th className="p-3">Verified</th>
              <th className="p-3">Last login</th>
              <th className="p-3">Status</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.email} className="border-b border-gray-50 hover:bg-cream/40">
                  <td className="p-3"><span className="text-gray-800 font-medium">{r.name || "(no name)"}</span><br /><span className="text-xs text-gray-400">{r.email}</span></td>
                  <td className="p-3 text-xs">
                    {(r.roles || []).map((role) => (
                      <span key={role} className="inline-block mr-1 px-1.5 py-0.5 rounded-sm text-[10px] uppercase tracking-wide border bg-white border-gray-200 text-gray-600">{role}</span>
                    ))}
                  </td>
                  <td className="p-3 text-xs text-gray-600">
                    {(r.tenants || []).slice(0, 2).map((t) => t.businessName || t.tenantId).join(", ")}
                    {r.tenantCount > 2 && <span className="text-gray-400"> +{r.tenantCount - 2}</span>}
                  </td>
                  <td className="p-3 text-xs">{r.emailVerified === null ? <span className="text-gray-300">—</span> : r.emailVerified ? <span className="text-green-600">✓</span> : <span className="text-amber-600">✗</span>}</td>
                  <td className="p-3 text-xs text-gray-500">{r.lastLoginAt ? fmtDate(r.lastLoginAt) : "—"}</td>
                  <td className="p-3"><PortalChip status={r.accountStatus} /></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-gray-400">No users match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
