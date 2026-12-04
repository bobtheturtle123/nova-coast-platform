"use client";

import { useState } from "react";

// Lets an agent edit their own listing's property-website content so the studio
// doesn't have to do it. Posts a whitelist of marketing fields to
// /api/[slug]/agent/website and reports the saved values back up.
const TEXT_FIELDS = [
  { key: "customName", label: "Listing headline", placeholder: "Stunning Modern Estate", full: true },
  { key: "status",     label: "Status",           placeholder: "For Sale" },
  { key: "price",      label: "Price",             placeholder: "$1,250,000" },
  { key: "beds",       label: "Beds",              placeholder: "4" },
  { key: "baths",      label: "Baths",             placeholder: "3" },
  { key: "sqft",       label: "Sq Ft",             placeholder: "2,800" },
  { key: "lotAcres",   label: "Lot size",          placeholder: "0.25 acres" },
  { key: "parking",    label: "Parking",           placeholder: "2-car garage" },
];
const AGENT_FIELDS = [
  { key: "agentName",      label: "Your name",    placeholder: "Jane Agent" },
  { key: "agentPhone",     label: "Phone",        placeholder: "(555) 123-4567" },
  { key: "agentEmail",     label: "Email",        placeholder: "jane@brokerage.com" },
  { key: "agentBrokerage", label: "Brokerage",    placeholder: "Coastal Realty" },
];

export default function ListingEditor({ slug, token, bookingId, pw, onSaved, primary = "#3486cf" }) {
  const init = {};
  [...TEXT_FIELDS, ...AGENT_FIELDS].forEach((f) => { init[f.key] = pw?.[f.key] ?? ""; });
  init.description = pw?.description ?? "";

  const [form, setForm]       = useState(init);
  const [features, setFeatures] = useState(Array.isArray(pw?.features) ? pw.features : []);
  const [saving, setSaving]   = useState(false);
  const [msg, setMsg]         = useState("");
  const [dirty, setDirty]     = useState(false);

  function set(key, val) {
    setForm((f) => ({ ...f, [key]: val }));
    setDirty(true);
    setMsg("");
  }
  function setFeature(i, val) {
    setFeatures((arr) => arr.map((x, idx) => (idx === i ? val : x)));
    setDirty(true); setMsg("");
  }
  function addFeature() { if (features.length < 20) { setFeatures((a) => [...a, ""]); setDirty(true); } }
  function removeFeature(i) { setFeatures((a) => a.filter((_, idx) => idx !== i)); setDirty(true); setMsg(""); }

  async function save() {
    setSaving(true); setMsg("");
    const fields = { ...form, features: features.map((f) => f.trim()).filter(Boolean) };
    try {
      const res = await fetch(`/api/${slug}/agent/website`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, bookingId, fields }),
      });
      const data = await res.json();
      if (data.ok) {
        setMsg("Saved. Your live site is updated.");
        setDirty(false);
        onSaved?.(data.fields || fields);
      } else {
        setMsg(data.error || "Failed to save.");
      }
    } catch { setMsg("Something went wrong."); }
    finally { setSaving(false); }
  }

  const inputCls = "w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#3486cf]/25 focus:border-[#3486cf]/40";

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5">
      <div className="flex items-start justify-between gap-3 mb-1">
        <p className="text-xs text-gray-400 uppercase tracking-wide">Edit Listing Details</p>
      </div>
      <p className="text-sm text-gray-500 mb-4 leading-snug">
        Update your listing info yourself — changes go live on your property website instantly.
      </p>

      {/* Property fields */}
      <div className="grid grid-cols-2 gap-3">
        {TEXT_FIELDS.map((f) => (
          <div key={f.key} className={f.full ? "col-span-2" : ""}>
            <label className="block text-xs font-medium text-gray-500 mb-1">{f.label}</label>
            <input className={inputCls} value={form[f.key]} placeholder={f.placeholder}
              onChange={(e) => set(f.key, e.target.value)} />
          </div>
        ))}
      </div>

      {/* Description */}
      <div className="mt-3">
        <label className="block text-xs font-medium text-gray-500 mb-1">Description</label>
        <textarea rows={5} className={`${inputCls} resize-none`} value={form.description}
          placeholder="Describe the property for buyers…"
          onChange={(e) => set("description", e.target.value)} />
      </div>

      {/* Features */}
      <div className="mt-4">
        <label className="block text-xs font-medium text-gray-500 mb-1.5">Key features <span className="text-gray-300 font-normal">(optional)</span></label>
        <div className="space-y-2">
          {features.map((feat, i) => (
            <div key={i} className="flex items-center gap-2">
              <input className={inputCls} value={feat} placeholder="e.g. Chef's kitchen with quartz counters"
                onChange={(e) => setFeature(i, e.target.value)} />
              <button type="button" onClick={() => removeFeature(i)}
                className="flex-shrink-0 w-8 h-8 rounded-lg border border-gray-200 text-gray-400 hover:text-red-500 hover:border-red-200 transition-colors">×</button>
            </div>
          ))}
          {features.length < 20 && (
            <button type="button" onClick={addFeature}
              className="text-xs font-medium text-gray-500 hover:text-gray-700 inline-flex items-center gap-1">
              + Add feature
            </button>
          )}
        </div>
      </div>

      {/* Agent contact */}
      <div className="mt-5 pt-4 border-t border-gray-100">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Your Contact Info</p>
        <div className="grid grid-cols-2 gap-3">
          {AGENT_FIELDS.map((f) => (
            <div key={f.key}>
              <label className="block text-xs font-medium text-gray-500 mb-1">{f.label}</label>
              <input className={inputCls} value={form[f.key]} placeholder={f.placeholder}
                onChange={(e) => set(f.key, e.target.value)} />
            </div>
          ))}
        </div>
      </div>

      <div className="mt-5 flex items-center gap-3 flex-wrap">
        <button onClick={save} disabled={saving || !dirty}
          className="text-sm font-semibold px-5 py-2 rounded-lg text-white transition-colors disabled:opacity-50"
          style={{ background: primary }}>
          {saving ? "Saving…" : "Save Changes"}
        </button>
        {msg && (
          <span className={`text-sm ${msg.includes("Saved") ? "text-emerald-600" : "text-red-500"}`}>{msg}</span>
        )}
      </div>
    </div>
  );
}
