"use client";

import { useState, useEffect } from "react";
import { authedFetch, useAuthedData, PageHeader, Spinner, BasisBadge, fmtUsd } from "../_ui";

export default function CostsPage() {
  const [range, setRange] = useState("month");
  const { data, loading, error, reload } = useAuthedData(() => `/api/superadmin/costs?range=${range}`, [range]);

  const [providers, setProviders] = useState(null);
  const [manual, setManual] = useState([]);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(null);

  useEffect(() => {
    if (data?.config) {
      setProviders(JSON.parse(JSON.stringify(data.config.providers || {})));
      setManual(JSON.parse(JSON.stringify(data.config.manual || [])));
    }
  }, [data]);

  const setP = (key, field, val) => setProviders((p) => ({ ...p, [key]: { ...p[key], [field]: val === "" ? null : Number(val) } }));
  const setM = (i, field, val) => setManual((m) => m.map((row, idx) => idx === i ? { ...row, [field]: field === "monthlyAmount" ? (val === "" ? null : Number(val)) : val } : row));
  const addManual = () => setManual((m) => [...m, { id: `m${Date.now()}`, label: "", monthlyAmount: null, note: "" }]);
  const removeManual = (i) => setManual((m) => m.filter((_, idx) => idx !== i));

  const save = async () => {
    setSaving(true); setSavedMsg(null);
    try {
      const res = await authedFetch("/api/superadmin/costs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providers, manual }),
      });
      if (res.ok) { setSavedMsg("Saved."); reload(); } else { const j = await res.json(); setSavedMsg(j.error || "Save failed."); }
    } catch (e) { setSavedMsg(e.message); } finally { setSaving(false); }
  };

  return (
    <div className="p-8">
      <PageHeader title="Operating Costs" subtitle="Provider cost model — measured where available, configurable where not" range={range} onRange={setRange} />

      {error && <div className="mb-4 p-3 rounded-sm bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      {loading ? <Spinner /> : data && (
        <>
          <div className="bg-white border border-gray-200 rounded-sm p-5 mb-6">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs text-gray-400 uppercase tracking-wide">Computed cost — {data.range.key} ({data.range.monthsInRange} mo)</p>
              <p className="text-lg font-bold font-display text-[#3486cf]">{fmtUsd(data.computed.totalKnownUsd)} <span className="text-xs font-normal text-gray-400">known</span></p>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-gray-400 uppercase border-b border-gray-100">
                <th className="py-2">Provider</th><th className="py-2 text-right">Units</th><th className="py-2 text-right">Rate</th><th className="py-2 text-right">Fixed/mo</th><th className="py-2 text-right">Amount</th><th className="py-2 text-right">Basis</th>
              </tr></thead>
              <tbody>
                {data.computed.lines.map((l, i) => (
                  <tr key={i} className="border-b border-gray-50 align-top">
                    <td className="py-2 text-gray-700">
                      {l.label}
                      {l.projected && <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-600 border border-amber-200 bg-amber-50 rounded px-1 py-0.5">projected</span>}
                      {l.note && <p className="text-[11px] text-gray-400 mt-0.5 max-w-sm font-normal normal-case">{l.note}</p>}
                    </td>
                    <td className="py-2 text-right text-gray-500">{l.units != null ? `${l.units} ${l.unit}` : "—"}</td>
                    <td className="py-2 text-right text-gray-500">{l.perUnit != null ? `$${l.perUnit}` : "—"}</td>
                    <td className="py-2 text-right text-gray-500">{l.monthlyFixed != null ? fmtUsd(l.monthlyFixed) : "—"}</td>
                    <td className="py-2 text-right font-medium">{l.unavailable ? <span className="text-gray-400">unavailable</span> : fmtUsd(l.amount)}</td>
                    <td className="py-2 text-right"><BasisBadge basis={l.basis} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.computed.lines.some((l) => l.projected) && <p className="text-xs text-gray-500 mt-3">Lines marked <strong>projected</strong> are run-rate estimates (current usage × time), not historical amounts billed. Storage has no per-month byte history, so its cost is always a projection of the current footprint.</p>}
            {data.computed.hasUnavailable && <p className="text-xs text-amber-600 mt-3">Some providers have no configured rate — their cost is shown as <strong>unavailable</strong>, never $0. Configure them below.</p>}
          </div>

          <div className="bg-white border border-gray-200 rounded-sm p-5">
            <p className="text-sm font-semibold text-gray-700 mb-1">Configure provider rates</p>
            <p className="text-xs text-gray-400 mb-4">Set a per-unit rate and/or a fixed monthly cost. Leave blank to keep a cost marked unavailable.</p>
            {providers && (data.providerDefs || []).map((def) => (
              <div key={def.key} className="flex flex-wrap items-center gap-3 py-2 border-b border-gray-50">
                <div className="w-48">
                  <p className="text-sm text-gray-700">{def.label}</p>
                  {def.measured && <span className="text-[10px] text-green-600">measured usage</span>}
                </div>
                {!def.fixedOnly && (
                  <label className="text-xs text-gray-500">Rate / {def.unit}
                    <input type="number" step="0.0001" className="ml-2 w-28 border border-gray-200 rounded-sm px-2 py-1"
                      value={providers[def.key]?.perUnit ?? ""} onChange={(e) => setP(def.key, "perUnit", e.target.value)} placeholder="unset" />
                  </label>
                )}
                <label className="text-xs text-gray-500">Fixed $/mo
                  <input type="number" step="0.01" className="ml-2 w-28 border border-gray-200 rounded-sm px-2 py-1"
                    value={providers[def.key]?.monthlyFixed ?? ""} onChange={(e) => setP(def.key, "monthlyFixed", e.target.value)} placeholder="unset" />
                </label>
              </div>
            ))}

            <p className="text-sm font-semibold text-gray-700 mt-5 mb-2">Manual cost line items</p>
            {manual.map((row, i) => (
              <div key={row.id || i} className="flex flex-wrap items-center gap-2 py-1.5">
                <input className="flex-1 min-w-[160px] border border-gray-200 rounded-sm px-2 py-1 text-sm" placeholder="Label (e.g. Domain renewals)"
                  value={row.label} onChange={(e) => setM(i, "label", e.target.value)} />
                <input type="number" step="0.01" className="w-28 border border-gray-200 rounded-sm px-2 py-1 text-sm" placeholder="$/mo"
                  value={row.monthlyAmount ?? ""} onChange={(e) => setM(i, "monthlyAmount", e.target.value)} />
                <input className="flex-1 min-w-[120px] border border-gray-200 rounded-sm px-2 py-1 text-sm" placeholder="Note"
                  value={row.note || ""} onChange={(e) => setM(i, "note", e.target.value)} />
                <button onClick={() => removeManual(i)} className="text-xs text-red-500 px-2">Remove</button>
              </div>
            ))}
            <button onClick={addManual} className="text-xs text-[#3486cf] mt-2">+ Add manual cost</button>

            <div className="flex items-center gap-3 mt-5">
              <button onClick={save} disabled={saving} className="btn-primary px-6 py-2 text-sm disabled:opacity-50">{saving ? "Saving…" : "Save cost model"}</button>
              {savedMsg && <span className="text-xs text-gray-500">{savedMsg}</span>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
