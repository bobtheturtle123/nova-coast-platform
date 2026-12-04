"use client";

import { useState } from "react";
import { LISTING_STATUSES, PROPERTY_TYPES } from "@/lib/listingFields";

// Lets an agent edit their own listing's property-website content so the studio
// doesn't have to do it. Agents get the SAME website-customization settings a
// tenant has — EXCEPT the layout/template (tenant-only) — posting a whitelist of
// fields to /api/[slug]/agent/website, which re-enforces the whitelist
// server-side. Reports the saved values back up so the live preview updates.
const TEXT_FIELDS = [
  { key: "customName", label: "Listing headline", placeholder: "Stunning Modern Estate", full: true },
  { key: "price",      label: "Price",            placeholder: "$1,250,000" },
  { key: "mlsNumber",  label: "MLS #",            placeholder: "SD123456" },
  { key: "beds",       label: "Beds",             placeholder: "4" },
  { key: "baths",      label: "Baths",            placeholder: "3" },
  { key: "sqft",       label: "Sq Ft",            placeholder: "2,800" },
  { key: "lotAcres",   label: "Lot size",         placeholder: "0.25 acres" },
  { key: "parking",    label: "Parking",          placeholder: "2-car garage" },
  { key: "videoUrl",   label: "Video URL",        placeholder: "https://youtu.be/…", full: true },
];
const AGENT_FIELDS = [
  { key: "agentName",      label: "Your name",    placeholder: "Jane Agent" },
  { key: "agentPhone",     label: "Phone",        placeholder: "(555) 123-4567" },
  { key: "agentEmail",     label: "Email",        placeholder: "jane@brokerage.com" },
  { key: "agentBrokerage", label: "Brokerage",    placeholder: "Coastal Realty" },
  { key: "agentPhoto",     label: "Headshot URL",     placeholder: "https://…/headshot.jpg", full: true },
  { key: "agentLogoUrl",   label: "Brokerage logo URL", placeholder: "https://…/logo.png",   full: true },
];
// Visibility toggles mirror the tenant's hide_* controls.
const TOGGLES = [
  { key: "branded",            label: "Show photographer branding on the public site", on: true },
  { key: "showAgentBranding",  label: "Show my agent branding on the public site",     on: true },
  { key: "hidden_price",       label: "Hide the price",       invert: true },
  { key: "hidden_type",        label: "Hide the property type", invert: true },
  { key: "hidden_videoUrl",    label: "Hide the video",       invert: true },
  { key: "hidden_description", label: "Hide the description",  invert: true },
  { key: "hidden_features",    label: "Hide the features",     invert: true },
];

export default function ListingEditor({ slug, token, bookingId, pw, onSaved, primary = "#3486cf" }) {
  const init = {};
  [...TEXT_FIELDS, ...AGENT_FIELDS].forEach((f) => { init[f.key] = pw?.[f.key] ?? ""; });
  init.description  = pw?.description ?? "";
  init.status       = pw?.status ?? "";
  init.type         = pw?.type ?? "";
  init.customPrimary = pw?.customPrimary ?? "";
  init.customAccent  = pw?.customAccent ?? "";
  TOGGLES.forEach((t) => { init[t.key] = pw?.[t.key] ?? (t.on ? true : false); });

  const [form, setForm]       = useState(init);
  const [features, setFeatures] = useState(Array.isArray(pw?.features) ? pw.features : []);
  const [coAgents, setCoAgents] = useState(Array.isArray(pw?.coAgents) ? pw.coAgents : []);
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

  function setCoAgent(i, key, val) {
    setCoAgents((arr) => arr.map((c, idx) => (idx === i ? { ...c, [key]: val } : c)));
    setDirty(true); setMsg("");
  }
  function addCoAgent() { if (coAgents.length < 3) { setCoAgents((a) => [...a, { name: "", email: "", phone: "", brokerage: "" }]); setDirty(true); } }
  function removeCoAgent(i) { setCoAgents((a) => a.filter((_, idx) => idx !== i)); setDirty(true); setMsg(""); }

  async function save() {
    setSaving(true); setMsg("");
    const fields = {
      ...form,
      features: features.map((f) => f.trim()).filter(Boolean),
      coAgents: coAgents
        .map((c) => ({
          name: (c.name || "").trim(),
          email: (c.email || "").trim(),
          phone: (c.phone || "").trim(),
          brokerage: (c.brokerage || "").trim(),
        }))
        .filter((c) => c.name || c.email || c.phone || c.brokerage),
    };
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

      {/* Status + type dropdowns */}
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Status</label>
          <select className={inputCls} value={form.status} onChange={(e) => set("status", e.target.value)}>
            <option value="">Select status…</option>
            {LISTING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Property type</label>
          <select className={inputCls} value={form.type} onChange={(e) => set("type", e.target.value)}>
            <option value="">Select type…</option>
            {PROPERTY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
      </div>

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

      {/* Appearance (color only — layout/template stays with the studio) */}
      <div className="mt-5 pt-4 border-t border-gray-100">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Site Colors</p>
        <div className="grid grid-cols-2 gap-3">
          {[{ key: "customPrimary", label: "Primary color" }, { key: "customAccent", label: "Accent color" }].map((c) => (
            <div key={c.key}>
              <label className="block text-xs font-medium text-gray-500 mb-1">{c.label}</label>
              <div className="flex items-center gap-2">
                <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(form[c.key]) ? form[c.key] : "#3486cf"}
                  onChange={(e) => set(c.key, e.target.value)}
                  className="h-9 w-12 rounded-lg border border-gray-200 bg-white p-0.5 cursor-pointer" />
                <input className={inputCls} value={form[c.key]} placeholder="#3486cf (optional)"
                  onChange={(e) => set(c.key, e.target.value)} />
              </div>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-gray-400 mt-1.5">Leave blank to use your photographer's default colors. The page layout is set by your photographer.</p>
      </div>

      {/* Visibility toggles */}
      <div className="mt-5 pt-4 border-t border-gray-100">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Visibility</p>
        <div className="space-y-2.5">
          {TOGGLES.map((t) => (
            <label key={t.key} className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-gray-600">{t.label}</span>
              <input type="checkbox" checked={!!form[t.key]}
                onChange={(e) => set(t.key, e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-[#3486cf] focus:ring-[#3486cf]/30" />
            </label>
          ))}
        </div>
      </div>

      {/* Agent contact */}
      <div className="mt-5 pt-4 border-t border-gray-100">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Your Contact Info</p>
        <div className="grid grid-cols-2 gap-3">
          {AGENT_FIELDS.map((f) => (
            <div key={f.key} className={f.full ? "col-span-2" : ""}>
              <label className="block text-xs font-medium text-gray-500 mb-1">{f.label}</label>
              <input className={inputCls} value={form[f.key]} placeholder={f.placeholder}
                onChange={(e) => set(f.key, e.target.value)} />
            </div>
          ))}
        </div>
      </div>

      {/* Co-agents */}
      <div className="mt-5 pt-4 border-t border-gray-100">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Co-Agents <span className="text-gray-300 font-normal normal-case">(optional, up to 3)</span></p>
        <div className="space-y-3">
          {coAgents.map((c, i) => (
            <div key={i} className="border border-gray-100 rounded-lg p-3 relative">
              <button type="button" onClick={() => removeCoAgent(i)}
                className="absolute top-2 right-2 w-6 h-6 rounded-md border border-gray-200 text-gray-400 hover:text-red-500 hover:border-red-200 transition-colors text-sm">×</button>
              <div className="grid grid-cols-2 gap-2.5 pr-6">
                <input className={inputCls} value={c.name || ""} placeholder="Name" onChange={(e) => setCoAgent(i, "name", e.target.value)} />
                <input className={inputCls} value={c.brokerage || ""} placeholder="Brokerage" onChange={(e) => setCoAgent(i, "brokerage", e.target.value)} />
                <input className={inputCls} value={c.phone || ""} placeholder="Phone" onChange={(e) => setCoAgent(i, "phone", e.target.value)} />
                <input className={inputCls} value={c.email || ""} placeholder="Email" onChange={(e) => setCoAgent(i, "email", e.target.value)} />
              </div>
            </div>
          ))}
          {coAgents.length < 3 && (
            <button type="button" onClick={addCoAgent}
              className="text-xs font-medium text-gray-500 hover:text-gray-700 inline-flex items-center gap-1">
              + Add co-agent
            </button>
          )}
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
