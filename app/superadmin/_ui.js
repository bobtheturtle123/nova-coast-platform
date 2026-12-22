"use client";

import { useEffect, useState, useCallback } from "react";
import { auth } from "@/lib/firebase";

export const RANGE_PRESETS = [
  { key: "today", label: "Today" },
  { key: "7d",    label: "7 days" },
  { key: "30d",   label: "30 days" },
  { key: "90d",   label: "90 days" },
  { key: "month", label: "This month" },
  { key: "year",  label: "This year" },
  { key: "all",   label: "All time" },
];

// Authenticated fetch against the superadmin API (attaches the Firebase ID token).
export async function authedFetch(path, opts = {}) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(path, {
    ...opts,
    headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` },
  });
  return res;
}

// Trigger a CSV download from an authed endpoint (fetch → blob, so the token header travels).
export async function downloadCsv(path, filename) {
  const res = await authedFetch(path);
  if (!res.ok) { alert("Export failed."); return; }
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(a.href);
}

// Hook: fetch JSON from an authed endpoint, re-fetching when `range` changes.
export function useAuthedData(pathFn, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    let alive = true;
    setLoading(true); setError(null);
    (async () => {
      try {
        const res = await authedFetch(pathFn());
        const json = await res.json();
        if (!alive) return;
        if (!res.ok) setError(json?.error || "Request failed");
        else setData(json);
      } catch (e) { if (alive) setError(e.message); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => load(), [load]);
  return { data, loading, error, reload: load };
}

export function RangePicker({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1">
      {RANGE_PRESETS.map((r) => (
        <button key={r.key} onClick={() => onChange(r.key)}
          className={`px-3 py-1.5 rounded-sm text-xs font-body border transition-colors
            ${value === r.key
              ? "bg-[#3486cf] text-white border-[#3486cf]"
              : "bg-white text-gray-600 border-gray-200 hover:border-[#3486cf]/40"}`}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

const BASIS_STYLES = {
  measured:    "bg-green-50 text-green-700 border-green-200",
  estimated:   "bg-amber-50 text-amber-700 border-amber-200",
  manual:      "bg-blue-50 text-blue-700 border-blue-200",
  unavailable: "bg-gray-100 text-gray-500 border-gray-300",
};
export function BasisBadge({ basis }) {
  if (!basis) return null;
  return (
    <span className={`inline-block px-1.5 py-0.5 rounded-sm text-[10px] uppercase tracking-wide border ${BASIS_STYLES[basis] || BASIS_STYLES.unavailable}`}>
      {basis}
    </span>
  );
}

export function fmtUsd(n) {
  if (n === null || n === undefined) return "—";
  return `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function fmtNum(n) {
  if (n === null || n === undefined) return "—";
  return Number(n).toLocaleString();
}
export function fmtBytes(n) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function Spinner() {
  return (
    <div className="flex justify-center py-16">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );
}

export function PageHeader({ title, subtitle, range, onRange, children }) {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between mb-6">
      <div>
        <h1 className="font-display text-2xl text-[#3486cf] mb-1">{title}</h1>
        {subtitle && <p className="text-gray-500 text-sm">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-3">
        {range !== undefined && <RangePicker value={range} onChange={onRange} />}
        {children}
      </div>
    </div>
  );
}
