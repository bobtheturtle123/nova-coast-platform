"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { auth } from "@/lib/firebase";
import { ZONE_COLORS } from "@/lib/zoneColors";
import { useDashboardPermissions } from "@/lib/dashboardPermissions";
import { isDemo, getDemoServiceAreas } from "@/lib/demoData";

// Scoped styles for the Service Areas workspace. Keeps the map lifecycle
// imperative (window.L) while making layout + controls responsive and
// native-app-like on mobile. Nothing here is tenant-specific.
const SA_CSS = `
.sa-map-card{
  position:relative; height:70vh; min-height:420px;
  border-radius:14px; overflow:hidden; border:1px solid #E9ECF0; background:#E8E5DC;
}
@media (min-width:1024px){
  .sa-map-card{ height:calc(100vh - 208px); min-height:560px; max-height:860px; }
}
/* Full-screen map editor on small screens while drawing / reshaping */
.sa-map-card.sa-full{
  position:fixed; inset:0; height:100vh !important; min-height:0;
  max-height:none; border-radius:0; border:0; z-index:1400;
}
.sa-ctrlbtn{
  width:40px; height:40px; background:#fff; border:1px solid #E9ECF0; border-radius:10px;
  display:flex; align-items:center; justify-content:center; color:#475569; cursor:pointer;
  box-shadow:0 2px 6px rgba(15,23,42,0.06); transition:border-color .12s, background .12s;
}
.sa-ctrlbtn:hover{ border-color:#C7D2E8; }
.sa-ctrlbtn:active{ background:#F3F6FA; }
.sa-select{
  -webkit-appearance:none; appearance:none; width:100%; height:40px;
  padding:0 34px 0 12px; font-size:13px; color:#0F172A; font-family:inherit;
  border:1px solid #E9ECF0; border-radius:10px; background:#fff; outline:none; cursor:pointer;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239CA3AF' stroke-width='2'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='M6 9l6 6 6-6'/%3E%3C/svg%3E");
  background-repeat:no-repeat; background-position:right 10px center;
}
.sa-select:focus{ border-color:#3486cf; box-shadow:0 0 0 3px rgba(52,134,207,0.12); }
.sa-search{
  width:100%; height:40px; padding:0 12px 0 34px; font-size:13px; color:#0F172A; font-family:inherit;
  border:1px solid #E9ECF0; border-radius:10px; background:#fff; outline:none;
}
.sa-search:focus{ border-color:#3486cf; box-shadow:0 0 0 3px rgba(52,134,207,0.12); }
.sa-row{
  background:#fff; border:1px solid #E9ECF0; border-radius:12px; padding:11px 13px;
  cursor:pointer; transition:border-color .14s, box-shadow .14s, transform .14s;
  width:100%; text-align:left;
}
.sa-row:hover{ border-color:#C7D2E8; box-shadow:0 4px 14px rgba(15,23,42,0.08); }
.sa-row.sel{ border-color:#3486cf; box-shadow:0 0 0 1px #3486cf, 0 6px 18px rgba(52,134,207,0.14); }
.sa-mapbar{
  position:absolute; left:50%; transform:translateX(-50%); bottom:16px; z-index:1402;
  max-width:calc(100% - 96px);
  background:#101317; color:#fff; border-radius:13px; box-shadow:0 14px 36px rgba(0,0,0,0.34);
  display:flex; align-items:center; gap:12px; padding:10px 12px 10px 16px;
  padding-bottom:calc(10px + env(safe-area-inset-bottom));
}
@media (max-width:480px){
  .sa-mapbar{ left:12px; right:12px; transform:none; max-width:none; justify-content:space-between; }
}
.sa-tab{
  flex:1; height:42px; border:none; background:transparent; font-size:13.5px; font-weight:600;
  color:#64748B; cursor:pointer; border-radius:9px; display:flex; align-items:center;
  justify-content:center; gap:7px;
}
.sa-tab.on{ background:#fff; color:#0F172A; box-shadow:0 1px 3px rgba(15,23,42,0.08); }
@media (max-width:1023px){
  /* avoid iOS zoom on focus */
  .sa-select, .sa-search{ font-size:16px; }
}
`;

// ── Zone modal ────────────────────────────────────────────────────────────────

function ZoneModal({ zone, teamMembers, onSave, onDelete, onClose, onAdjustShape }) {
  const [form, setForm] = useState({
    name:       zone?.name       || "",
    type:       zone?.type       || "include",
    color:      zone?.color      || ZONE_COLORS[0],
    assignedTo: zone?.assignedTo || [],
    // Travel fee charged for this zone, per photographer: { [memberId]: amount }.
    feeByPhotographer: zone?.feeByPhotographer || {},
    notes:      zone?.notes      || "",
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const confirmTimer = useRef(null);

  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  function toggleMember(id) {
    setForm(f => ({
      ...f,
      assignedTo: f.assignedTo.includes(id)
        ? f.assignedTo.filter(x => x !== id)
        : [...f.assignedTo, id],
    }));
  }

  function setFee(id, value) {
    setForm(f => ({ ...f, feeByPhotographer: { ...f.feeByPhotographer, [id]: value } }));
  }

  async function handleSave() {
    if (!form.name.trim()) return;
    setSaving(true);
    await onSave(form);
    setSaving(false);
  }

  // Two-step delete safeguard — a stray click can't wipe a zone.
  function handleDeleteClick() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      confirmTimer.current = setTimeout(() => setConfirmDelete(false), 3500);
      return;
    }
    clearTimeout(confirmTimer.current);
    onDelete();
  }

  const labelStyle = { fontSize: 11.5, fontWeight: 600, color: "#0F172A", display: "block", marginBottom: 5 };
  const inputStyle = {
    width: "100%", height: 42, padding: "0 12px", fontSize: 14,
    border: "1px solid #E9ECF0", borderRadius: 10, outline: "none",
    background: "#fff", color: "#0F172A", fontFamily: "inherit",
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)", padding: "0 16px" }}>
      <div style={{ position: "absolute", inset: 0 }} onClick={onClose} />
      <div className="relative" style={{
        background: "#fff", borderRadius: 18, width: "100%", maxWidth: 480, maxHeight: "92vh", overflowY: "auto",
        boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)",
      }}>
        <div style={{ position: "sticky", top: 0, background: "#fff", padding: "16px 20px", borderBottom: "1px solid #E9ECF0", display: "flex", alignItems: "center", justifyContent: "space-between", borderRadius: "18px 18px 0 0", zIndex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#0F172A" }}>{zone?.id ? "Manage Zone" : "New Zone"}</h2>
          <button onClick={onClose} style={{ width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 7, border: "none", background: "transparent", cursor: "pointer", fontSize: 18, color: "#9CA3AF", lineHeight: 1 }}
            onMouseEnter={e => e.currentTarget.style.background = "#F3F4F6"}
            onMouseLeave={e => e.currentTarget.style.background = "transparent"}>×</button>
        </div>

        <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label style={labelStyle}>Zone Name</label>
            <input type="text" value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Downtown, North County"
              style={inputStyle}
              onFocus={e => { e.target.style.borderColor = "#3486cf"; e.target.style.boxShadow = "0 0 0 3px rgba(52,134,207,0.12)"; }}
              onBlur={e => { e.target.style.borderColor = "#E9ECF0"; e.target.style.boxShadow = "none"; }} />
          </div>

          <div>
            <label style={labelStyle}>Zone Type</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {[
                { value: "include", label: "Service Area",  desc: "You work in this zone" },
                { value: "exclude", label: "Excluded Area", desc: "You don't work here" },
              ].map(opt => {
                const on = form.type === opt.value;
                const isExclude = opt.value === "exclude";
                return (
                  <button key={opt.value} type="button"
                    onClick={() => setForm(f => ({ ...f, type: opt.value }))}
                    style={{
                      padding: 12, borderRadius: 10, textAlign: "left", cursor: "pointer",
                      border: on ? `1.5px solid ${isExclude ? "#DC2626" : "#3486cf"}` : "1.5px solid #E9ECF0",
                      background: on ? (isExclude ? "#FEE2E2" : "#EEF4FA") : "#fff",
                      transition: "all 0.12s",
                    }}>
                    <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: on ? (isExclude ? "#DC2626" : "#0F172A") : "#6B7280" }}>{opt.label}</p>
                    <p style={{ margin: "3px 0 0", fontSize: 11.5, color: "#9CA3AF" }}>{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label style={labelStyle}>Zone Color</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {ZONE_COLORS.map(c => (
                <button key={c} type="button"
                  onClick={() => setForm(f => ({ ...f, color: c }))}
                  aria-label={`Color ${c}`}
                  style={{
                    width: 30, height: 30, borderRadius: "50%", background: c, border: "none", cursor: "pointer",
                    transform: form.color === c ? "scale(1.1)" : "scale(1)",
                    boxShadow: form.color === c ? "0 0 0 2px #fff, 0 0 0 4px #9CA3AF" : "none",
                    transition: "all 0.12s",
                  }} />
              ))}
            </div>
            {form.type === "exclude" && (
              <p style={{ fontSize: 11, color: "#9CA3AF", marginTop: 6 }}>Excluded areas always render in red on the map.</p>
            )}
          </div>

          {teamMembers.length > 0 && (
            <div>
              <label style={labelStyle}>Assign Photographers &amp; Travel Fee</label>
              <p style={{ fontSize: 11.5, color: "#9CA3AF", marginBottom: 8 }}>Only assigned photographers are scheduled here. Set each one&apos;s travel fee for this zone — the fee charged depends on who covers it.</p>
              <div style={{ border: "1px solid #E9ECF0", borderRadius: 10, padding: "4px 0", maxHeight: 220, overflowY: "auto" }}>
                {teamMembers.map(m => {
                  const assigned = form.assignedTo.includes(m.id);
                  return (
                  <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px" }}
                    onMouseEnter={e => e.currentTarget.style.background = "#F9FAFB"}
                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                    <div onClick={() => toggleMember(m.id)} style={{
                      width: 16, height: 16, borderRadius: 4, cursor: "pointer", border: assigned ? "none" : "1.5px solid #D1D5DB",
                      background: assigned ? "#3486cf" : "#fff",
                      display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                    }}>
                      {assigned && (
                        <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                          <path d="M2.5 6L5 8.5 9.5 3.5" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      )}
                    </div>
                    <div onClick={() => toggleMember(m.id)} style={{ width: 24, height: 24, borderRadius: "50%", background: m.color || "#6B7280", color: "#fff", fontSize: 10, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "pointer" }}>
                      {m.name?.[0]?.toUpperCase()}
                    </div>
                    <span onClick={() => toggleMember(m.id)} style={{ fontSize: 13, color: "#0F172A", flex: 1, cursor: "pointer" }}>{m.name}</span>
                    {assigned ? (
                      <div style={{ position: "relative", flexShrink: 0 }}>
                        <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "#9CA3AF" }}>$</span>
                        <input type="number" min="0" step="1" inputMode="decimal"
                          value={form.feeByPhotographer[m.id] ?? ""}
                          onChange={e => setFee(m.id, e.target.value)}
                          placeholder="0"
                          style={{ width: 84, height: 34, padding: "0 8px 0 18px", fontSize: 13, border: "1px solid #E9ECF0", borderRadius: 8, outline: "none", color: "#0F172A" }} />
                      </div>
                    ) : (
                      <span style={{ fontSize: 11, color: "#9CA3AF" }}>{m.role}</span>
                    )}
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label style={labelStyle}>Notes (optional)</label>
            <input type="text" value={form.notes}
              onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
              placeholder="e.g. Avoid during rush hour"
              style={inputStyle}
              onFocus={e => { e.target.style.borderColor = "#3486cf"; e.target.style.boxShadow = "0 0 0 3px rgba(52,134,207,0.12)"; }}
              onBlur={e => { e.target.style.borderColor = "#E9ECF0"; e.target.style.boxShadow = "none"; }} />
          </div>
        </div>

        <div style={{ position: "sticky", bottom: 0, padding: "12px 20px", borderTop: "1px solid #E9ECF0", background: "#FAFAFA", borderRadius: "0 0 18px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 8 }}>
            {zone?.id && (
              <button onClick={handleDeleteClick}
                style={{ height: 36, padding: "0 14px", border: `1px solid ${confirmDelete ? "#DC2626" : "transparent"}`, background: confirmDelete ? "#DC2626" : "transparent", color: confirmDelete ? "#fff" : "#DC2626", borderRadius: 9, fontSize: 13, fontWeight: confirmDelete ? 600 : 500, cursor: "pointer" }}
                onMouseEnter={e => { if (!confirmDelete) { e.currentTarget.style.background = "#FEE2E2"; e.currentTarget.style.borderColor = "#FECACA"; } }}
                onMouseLeave={e => { if (!confirmDelete) { e.currentTarget.style.background = "transparent"; e.currentTarget.style.borderColor = "transparent"; } }}>
                {confirmDelete ? "Click again to delete" : "Delete zone"}
              </button>
            )}
            {zone?.id && zone?.paths?.length >= 3 && onAdjustShape && (
              <button onClick={() => onAdjustShape(zone)}
                style={{ height: 36, padding: "0 14px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: "pointer" }}
                onMouseEnter={e => e.currentTarget.style.borderColor = "#C7D2E8"}
                onMouseLeave={e => e.currentTarget.style.borderColor = "#E9ECF0"}>
                Edit boundary
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
            <button onClick={onClose}
              style={{ height: 36, padding: "0 14px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>
              Cancel
            </button>
            <button onClick={handleSave} disabled={saving || !form.name.trim()}
              style={{ height: 36, padding: "0 18px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: saving || !form.name.trim() ? "not-allowed" : "pointer", opacity: saving || !form.name.trim() ? 0.6 : 1 }}>
              {saving ? "Saving…" : "Save Zone"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── GeoJSON import preview / confirmation ─────────────────────────────────────

function ImportPreviewModal({ preview, importing, onConfirm, onCancel }) {
  if (!preview) return null;
  const { fileName, features, error } = preview;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)", padding: "0 16px" }}>
      <div style={{ position: "absolute", inset: 0 }} onClick={onCancel} />
      <div className="relative" style={{ background: "#fff", borderRadius: 18, width: "100%", maxWidth: 460, maxHeight: "88vh", display: "flex", flexDirection: "column", boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)" }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #E9ECF0" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#0F172A" }}>Import GeoJSON</h2>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "#9CA3AF", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fileName}</p>
        </div>

        {error ? (
          <div style={{ padding: "20px" }}>
            <div style={{ background: "#FEF3C7", border: "1px solid #FDE68A", color: "#92400E", borderRadius: 10, padding: "12px 14px", fontSize: 13, lineHeight: 1.5 }}>
              {error}
            </div>
          </div>
        ) : (
          <>
            <div style={{ padding: "14px 20px", borderBottom: "1px solid #F3F4F6" }}>
              <p style={{ margin: 0, fontSize: 13, color: "#0F172A" }}>
                <strong>{features.length}</strong> boundar{features.length === 1 ? "y" : "ies"} ready to import as new service area{features.length === 1 ? "" : "s"}.
              </p>
              <p style={{ margin: "4px 0 0", fontSize: 11.5, color: "#9CA3AF" }}>Your existing zones are kept — nothing is overwritten.</p>
            </div>
            <div style={{ overflowY: "auto", padding: "8px 12px", flex: 1 }}>
              {features.map((f, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 8px" }}>
                  <span style={{ width: 12, height: 12, borderRadius: 3, background: f.color, flexShrink: 0 }} />
                  <span style={{ fontSize: 13, color: "#0F172A", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
                  <span style={{ fontSize: 11.5, color: "#9CA3AF", flexShrink: 0 }}>{f.paths.length} points</span>
                </div>
              ))}
            </div>
          </>
        )}

        <div style={{ padding: "12px 20px", borderTop: "1px solid #E9ECF0", background: "#FAFAFA", borderRadius: "0 0 18px 18px", display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={onCancel}
            style={{ height: 36, padding: "0 14px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>
            Cancel
          </button>
          {!error && (
            <button onClick={onConfirm} disabled={importing}
              style={{ height: 36, padding: "0 18px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: importing ? "not-allowed" : "pointer", opacity: importing ? 0.6 : 1 }}>
              {importing ? "Importing…" : `Import ${features.length} zone${features.length === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Address search (Nominatim — no API key needed) ────────────────────────────

function AddressSearch({ mapRef, mapReady, onUseArea, creatingArea }) {
  const [query,     setQuery]     = useState("");
  const [results,   setResults]   = useState([]);
  const [open,      setOpen]      = useState(false);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef(null);
  const inputRef    = useRef(null);
  const wrapRef     = useRef(null);

  useEffect(() => {
    function handler(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); inputRef.current?.focus(); }
    }
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    function handler(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  function handleChange(e) {
    const val = e.target.value;
    setQuery(val);
    clearTimeout(debounceRef.current);
    if (!val.trim() || val.length < 2) { setResults([]); setOpen(false); return; }
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const data = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(val)}&format=json&limit=6`
        ).then(r => r.json());
        setResults(data || []);
        setOpen(true);
      } catch {}
      setSearching(false);
    }, 300);
  }

  function selectResult(r) {
    mapRef.current?.setView([parseFloat(r.lat), parseFloat(r.lon)], 13, { animate: true });
    setQuery((r.display_name || "").split(",").slice(0, 2).join(",").trim());
    setOpen(false);
    setResults([]);
  }

  function handleKeyDown(e) {
    if (e.key === "Escape") { setOpen(false); inputRef.current?.blur(); }
    if (e.key === "Enter" && results.length > 0) selectResult(results[0]);
  }

  if (!mapReady) return null;

  return (
    <div ref={wrapRef} style={{ position: "absolute", top: 14, left: 14, right: 66, maxWidth: 420, zIndex: 1001 }}>
      <div style={{ background: "#fff", border: "1px solid #E9ECF0", borderRadius: 10, boxShadow: "0 4px 12px rgba(15,23,42,0.08)", display: "flex", alignItems: "center", gap: 10, padding: "0 14px", height: 42 }}>
        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" strokeWidth="2" style={{ flexShrink: 0 }}>
          <circle cx="11" cy="11" r="8"/><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35"/>
        </svg>
        <input ref={inputRef} type="text" value={query} onChange={handleChange} onKeyDown={handleKeyDown}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder="Search address, city, or ZIP…"
          style={{ flex: 1, minWidth: 0, border: "none", outline: "none", fontSize: 14, color: "#0F172A", background: "transparent", fontFamily: "inherit" }} />
        {searching && <div className="w-3 h-3 border-2 border-gray-200 border-t-gray-400 rounded-full animate-spin flex-shrink-0" />}
        {query && !searching && (
          <button onClick={() => { setQuery(""); setResults([]); setOpen(false); }}
            style={{ color: "#9CA3AF", fontSize: 16, lineHeight: 1, border: "none", background: "transparent", cursor: "pointer", flexShrink: 0 }}>×</button>
        )}
        {!query && (
          <span className="hidden sm:inline" style={{ fontSize: 10, color: "#9CA3AF", padding: "2px 6px", border: "1px solid #E5E7EB", borderRadius: 4, background: "#FAFAFA", fontFamily: "monospace", flexShrink: 0 }}>⌘K</span>
        )}
      </div>
      {open && results.length > 0 && (
        <div style={{ marginTop: 4, background: "#fff", border: "1px solid #E9ECF0", borderRadius: 10, boxShadow: "0 8px 24px rgba(15,23,42,0.10)", overflow: "hidden" }}>
          {results.map((r, i) => {
            const parts = (r.display_name || "").split(",");
            // City/county/state/region results have a real boundary we can import.
            const isArea = ["administrative", "boundary", "city", "town", "county", "state", "region", "village", "municipality"].includes(r.type)
              || ["administrative"].includes(r.class) || r.class === "boundary";
            return (
              <div key={r.place_id || i}
                style={{ display: "flex", alignItems: "center", borderBottom: i < results.length - 1 ? "1px solid #F3F4F6" : "none" }}
                onMouseEnter={e => e.currentTarget.style.background = "#F9FAFB"}
                onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                <button onClick={() => selectResult(r)}
                  style={{ flex: 1, minWidth: 0, padding: "10px 14px", background: "transparent", border: "none", cursor: "pointer", textAlign: "left" }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: "#0F172A", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{parts[0]?.trim()}</p>
                  <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "#9CA3AF", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{parts.slice(1, 3).join(",").trim()}</p>
                </button>
                {isArea && (
                  <button onClick={() => { onUseArea?.(r); setOpen(false); }} disabled={creatingArea}
                    title="Create a service area from this place's real boundary"
                    style={{ flexShrink: 0, margin: "0 10px", padding: "6px 10px", fontSize: 11.5, fontWeight: 600, color: "#1E5A8A", background: "#EEF5FC", border: "1px solid #CFE3F5", borderRadius: 7, cursor: "pointer", whiteSpace: "nowrap" }}>
                    {creatingArea ? "Adding…" : "+ Add area"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function ServiceAreasPage() {
  const mapContainerRef = useRef(null);
  const mapRef          = useRef(null);
  const zoneLayersRef   = useRef([]);
  const pendingLayerRef = useRef(null);
  const mapLoadedRef    = useRef(false);
  const zonesRef        = useRef([]);
  const fileInputRef    = useRef(null);
  const lastFitRef      = useRef(null);   // geometry signature of the last auto-fit
  const selectedIdRef   = useRef(null);
  const onZoneClickRef  = useRef(() => {});

  // Drawing state — all in refs so handlers don't capture stale values
  const drawVertsRef   = useRef([]);   // [[lat,lng], ...]
  const drawPolyRef    = useRef(null); // growing polyline
  const drawPrevRef    = useRef(null); // preview line cursor→last vertex
  const drawMkrsRef    = useRef([]);   // vertex dot markers
  const drawCleanupRef = useRef(null); // teardown fn set by startDrawing
  const finishDrawRef  = useRef(null); // finish fn set by startDrawing

  const [zones,          setZones]          = useState([]);
  const [teamMembers,    setTeamMembers]    = useState([]);
  const [tenant,         setTenant]         = useState(null);
  const [loading,        setLoading]        = useState(true);
  // When the owner personally shoots, include them as an assignable photographer
  // (same "__owner__" identity used by scheduling) so they can cover a zone too.
  const ownerMember = { id: "__owner__", name: tenant?.ownerName || tenant?.businessName || "You", color: tenant?.branding?.primaryColor || "#3486cf", role: "photographer" };
  const assignableMembers = (tenant?.ownerShoots !== false) ? [ownerMember, ...teamMembers] : teamMembers;
  const [mapsReady,      setMapsReady]      = useState(false);
  const [mapInitialized, setMapInitialized] = useState(false);
  const [editing,        setEditing]        = useState(null);
  const [drawingMode,    setDrawingMode]    = useState(false);
  const [drawVertCount,  setDrawVertCount]  = useState(0);
  const [pendingPaths,   setPendingPaths]   = useState(null);
  const [msg,            setMsg]            = useState({ text: "", type: "success" });
  const [filterPhotog,   setFilterPhotog]   = useState("all");
  const [importing,      setImporting]      = useState(false);
  const [importPreview,  setImportPreview]  = useState(null);
  const [creatingArea,   setCreatingArea]   = useState(false);
  const [shapeEditing,   setShapeEditing]   = useState(null); // zone whose pins are being dragged
  const [selectedId,     setSelectedId]     = useState(null);
  const [zoneQuery,      setZoneQuery]      = useState("");
  const [activeTab,      setActiveTab]      = useState("map"); // mobile tabs: map | zones
  const [isMobile,       setIsMobile]       = useState(false);
  const shapeMarkersRef  = useRef([]);
  const shapePolyRef     = useRef(null);
  const shapePathsRef    = useRef([]);

  const { userRole } = useDashboardPermissions();
  const isOwnerOrAdmin = userRole === "owner" || userRole === "admin" || userRole === null;

  // Track the mobile/desktop breakpoint (two-column layout kicks in at lg = 1024px,
  // since the dashboard sidebar already claims 240px at md and would cramp the map).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 1023px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  // Load data
  useEffect(() => {
    if (isDemo()) {
      const d = getDemoServiceAreas();
      setZones(d.zones);
      setTeamMembers(d.teamMembers);
      setTenant(d.tenant);
      setLoading(false);
      return;
    }
    auth.currentUser?.getIdToken().then(async token => {
      const h = { Authorization: `Bearer ${token}` };
      const [zonesRes, teamRes, tenantRes] = await Promise.all([
        fetch("/api/dashboard/service-areas", { headers: h }),
        fetch("/api/dashboard/team",          { headers: h }),
        fetch("/api/dashboard/tenant",        { headers: h }),
      ]);
      if (zonesRes.ok)  { const d = await zonesRes.json();  setZones(d.zones || []); }
      if (teamRes.ok)   { const d = await teamRes.json();   setTeamMembers(d.members || []); }
      if (tenantRes.ok) { const d = await tenantRes.json(); setTenant(d.tenant || null); }
      setLoading(false);
    });
  }, []);

  // Load Leaflet (only — no Leaflet.draw, drawing is implemented manually)
  useEffect(() => {
    if (window.L) { setMapsReady(true); return; }

    function injectLink(href, id) {
      if (document.getElementById(id)) return;
      const l = document.createElement("link");
      l.id = id; l.rel = "stylesheet"; l.href = href;
      document.head.appendChild(l);
    }
    function injectScript(src, id, isReady, onReady) {
      if (isReady()) { onReady(); return; }
      const ex = document.getElementById(id);
      if (ex) { ex.addEventListener("load", onReady, { once: true }); return; }
      const s = document.createElement("script");
      s.id = id; s.src = src; s.async = true;
      s.addEventListener("load", onReady, { once: true });
      document.head.appendChild(s);
    }

    injectLink("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "leaflet-css");
    injectScript(
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "leaflet-js",
      () => !!window.L,
      () => setMapsReady(true)
    );
  }, []);

  // renderZones — redraws saved zones on the Leaflet map, with the selected
  // zone highlighted and brought to the front. Click selects (not edit).
  const renderZones = useCallback(() => {
    const map = mapRef.current;
    if (!map || !window.L) return;
    zoneLayersRef.current.forEach(l => { try { map.removeLayer(l); } catch {} });
    zoneLayersRef.current = [];
    zonesRef.current.forEach(zone => {
      if (!zone.paths?.length) return;
      const color    = zone.type === "exclude" ? "#EF4444" : (zone.color || "#3B82F6");
      const selected = selectedIdRef.current === zone.id;
      const latlngs  = zone.paths.map(p => [p.lat, p.lng]);
      let poly;
      try {
        poly = window.L.polygon(latlngs, {
          color, fillColor: color,
          fillOpacity: selected ? 0.38 : 0.2,
          weight: selected ? 3.5 : 2,
          dashArray: zone.type === "exclude" ? "5 4" : null,
        });
      } catch { return; }
      poly.on("click",     () => onZoneClickRef.current(zone));
      poly.on("mouseover", () => { map.getContainer().style.cursor = "pointer"; });
      poly.on("mouseout",  () => { map.getContainer().style.cursor = ""; });
      poly.addTo(map);
      if (selected) { try { poly.bringToFront(); } catch {} }
      zoneLayersRef.current.push(poly);
    });
  }, []);

  // Init Leaflet map
  useEffect(() => {
    if (!mapsReady || !mapContainerRef.current || mapLoadedRef.current) return;
    if (!window.L) return;

    mapLoadedRef.current = true;

    const currentZones = zonesRef.current;
    // Sensible opening view when the tenant has no drawn geometry yet. When they
    // DO have zones, the fit-to-zones effect below snaps to their real bounds.
    let initCenter = [39.8283, -98.5795];
    let initZoom   = 4;
    if (!currentZones.some(z => z.paths?.length >= 3)) {
      const dc = tenant?.defaultCoords;
      if (dc?.lat && dc?.lng) { initCenter = [dc.lat, dc.lng]; initZoom = dc.zoom || 10; }
    }

    const map = window.L.map(mapContainerRef.current, {
      center: initCenter, zoom: initZoom, zoomControl: false,
    });
    window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    setMapInitialized(true);
    renderZones();

    return () => {
      try { map.remove(); } catch {}
      mapRef.current    = null;
      mapLoadedRef.current = false;
      lastFitRef.current = null;
      setMapInitialized(false);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapsReady]);

  zonesRef.current      = zones;
  selectedIdRef.current = selectedId;
  onZoneClickRef.current = selectZone;

  useEffect(() => {
    if (mapInitialized) renderZones();
  }, [zones, selectedId, mapInitialized, renderZones]);

  // Auto-fit the map to the tenant's real saved boundaries once they load (and
  // again if the set of zones meaningfully changes — e.g. after an import).
  // Adapted from the FitServiceZones reference to our imperative map lifecycle:
  // a geometry signature stands in for `fitKey` so a plain rerender never refits.
  const geomKey = zones
    .filter(z => z.paths?.length >= 3)
    .map(z => `${z.id}:${z.paths.length}`)
    .join("|");

  useEffect(() => {
    if (!mapInitialized || !mapRef.current || !window.L) return;
    if (!geomKey) return;
    if (lastFitRef.current === geomKey) return;
    fitAllZones(false);
    lastFitRef.current = geomKey;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapInitialized, geomKey]);

  // Leaflet needs invalidateSize whenever its container becomes visible or
  // changes size (mobile tab switch, entering/leaving the full-screen editor).
  useEffect(() => {
    if (!mapInitialized) return;
    const t = setTimeout(() => { try { mapRef.current?.invalidateSize(); } catch {} }, 80);
    return () => clearTimeout(t);
  }, [activeTab, drawingMode, shapeEditing, isMobile, mapInitialized]);

  useEffect(() => {
    function onResize() { try { mapRef.current?.invalidateSize(); } catch {} }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Escape cancels drawing
  useEffect(() => {
    if (!drawingMode) return;
    const handler = (e) => { if (e.key === "Escape") cancelDrawing(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawingMode]);

  // ── Selection + camera ──────────────────────────────────────────────────────

  function focusZone(zone, animate = true) {
    const map = mapRef.current;
    if (!map || !window.L || !zone?.paths?.length) return;
    try {
      const b = window.L.polygon(zone.paths.map(p => [p.lat, p.lng])).getBounds();
      if (b.isValid()) map.fitBounds(b, { padding: [60, 60], maxZoom: 14, animate });
    } catch {}
  }

  function fitAllZones(animate = true) {
    const map = mapRef.current;
    if (!map || !window.L) return;
    const bounds = window.L.latLngBounds([]);
    zonesRef.current.forEach(z => {
      if (!z.paths || z.paths.length < 3) return;
      try {
        const b = window.L.polygon(z.paths.map(p => [p.lat, p.lng])).getBounds();
        if (b.isValid()) bounds.extend(b);
      } catch {}
    });
    if (!bounds.isValid()) return;
    try { map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12, animate }); } catch {}
  }

  function selectZone(zone) {
    if (!zone?.id) return;
    setSelectedId(zone.id);
    if (!isMobile) focusZone(zone);
  }

  // From the directory on mobile: show the zone on the map tab.
  function showZoneOnMap(zone) {
    setSelectedId(zone.id);
    setActiveTab("map");
    setTimeout(() => { try { mapRef.current?.invalidateSize(); } catch {}; focusZone(zone); }, 120);
  }

  function startDrawing() {
    const map = mapRef.current;
    if (!map || !window.L) return;
    setSelectedId(null);
    if (isMobile) setActiveTab("map");

    // Clear any previous draw state
    drawVertsRef.current = [];
    setDrawVertCount(0);

    // Dashed polyline showing the shape so far
    const poly = window.L.polyline([], {
      color: "#3486cf", weight: 2.5, dashArray: "6,4", interactive: false,
    });
    poly.addTo(map);
    drawPolyRef.current = poly;

    // Thin preview line from last vertex to cursor
    const prev = window.L.polyline([], {
      color: "#3486cf", weight: 1.5, dashArray: "4,3", opacity: 0.55, interactive: false,
    });
    prev.addTo(map);
    drawPrevRef.current = prev;

    map.getContainer().style.cursor = "crosshair";

    // ── inner handlers (closures capture map + refs correctly) ──

    function addVertex(latlng) {
      const pt = [latlng.lat, latlng.lng];
      drawVertsRef.current = [...drawVertsRef.current, pt];
      setDrawVertCount(drawVertsRef.current.length);

      // Small white-outlined dot for each placed vertex
      const m = window.L.circleMarker(pt, {
        radius: 5, color: "#fff", fillColor: "#3486cf",
        fillOpacity: 1, weight: 2, interactive: false,
      });
      m.addTo(map);
      drawMkrsRef.current.push(m);
      drawPolyRef.current?.setLatLngs(drawVertsRef.current);
    }

    function onClickMap(e) {
      const verts = drawVertsRef.current;

      // ≥3 vertices: check if click is near the first vertex (close shape)
      if (verts.length >= 3) {
        const p0 = map.latLngToContainerPoint(verts[0]);
        const pC = map.latLngToContainerPoint(e.latlng);
        if (Math.hypot(p0.x - pC.x, p0.y - pC.y) <= 15) {
          finish();
          return;
        }
      }

      addVertex(e.latlng);
    }

    function onMoveMap(e) {
      const verts = drawVertsRef.current;
      if (!verts.length) return;
      drawPrevRef.current?.setLatLngs([
        verts[verts.length - 1],
        [e.latlng.lat, e.latlng.lng],
      ]);
    }

    function cleanup() {
      map.off("click", onClickMap);
      map.off("mousemove", onMoveMap);
      map.getContainer().style.cursor = "";
      if (drawPolyRef.current) { try { map.removeLayer(drawPolyRef.current); } catch {} drawPolyRef.current = null; }
      if (drawPrevRef.current) { try { map.removeLayer(drawPrevRef.current); } catch {} drawPrevRef.current = null; }
      drawMkrsRef.current.forEach(m => { try { map.removeLayer(m); } catch {} });
      drawMkrsRef.current = [];
      drawVertsRef.current = [];
      setDrawVertCount(0);
    }

    function finish() {
      const verts = drawVertsRef.current;
      if (verts.length < 3) { cleanup(); setDrawingMode(false); return; }
      cleanup();
      const paths   = verts.map(([lat, lng]) => ({ lat, lng }));
      const polygon = window.L.polygon(verts, {
        color: "#3486cf", fillColor: "#3486cf", fillOpacity: 0.15, weight: 2,
      });
      polygon.addTo(map);
      pendingLayerRef.current = polygon;
      setPendingPaths(paths);
      setEditing({ isNew: true, paths });
      setDrawingMode(false);
    }

    drawCleanupRef.current = cleanup;
    finishDrawRef.current  = finish;

    map.on("click",     onClickMap);
    map.on("mousemove", onMoveMap);

    setDrawingMode(true);
  }

  function cancelDrawing() {
    drawCleanupRef.current?.();
    if (pendingLayerRef.current && mapRef.current) {
      try { mapRef.current.removeLayer(pendingLayerRef.current); } catch {}
      pendingLayerRef.current = null;
    }
    setPendingPaths(null);
    setDrawingMode(false);
    setEditing(null);
  }

  // Build an accurate service-area polygon from a typed place (city/county/state)
  // using OpenStreetMap's real administrative boundary — no API key needed.
  async function createAreaFromResult(r) {
    if (!window.L || !mapRef.current) return;
    setCreatingArea(true);
    try {
      const prefix = { node: "N", way: "W", relation: "R" }[r.osm_type] || "R";
      const url = `https://nominatim.openstreetmap.org/lookup?osm_ids=${prefix}${r.osm_id}&format=json&polygon_geojson=1&polygon_threshold=0.001`;
      const data = await fetch(url, { headers: { "Accept-Language": "en" } }).then(res => res.json()).catch(() => null);
      const geo = data?.[0]?.geojson;
      if (!geo) { showMsg("Couldn't load that area's boundary. Try drawing it instead.", "warn"); return; }

      // Pick the outer ring of the largest polygon (handles MultiPolygon islands).
      let ring = null;
      if (geo.type === "Polygon") ring = geo.coordinates[0];
      else if (geo.type === "MultiPolygon") {
        ring = geo.coordinates.map(p => p[0]).sort((a, b) => b.length - a.length)[0];
      }
      if (!ring || ring.length < 3) { showMsg("That place has no usable boundary. Try a city or county.", "warn"); return; }

      const paths = ringToPaths(ring);

      // Clear any in-progress drawing/pending layer first.
      drawCleanupRef.current?.();
      if (pendingLayerRef.current) { try { mapRef.current.removeLayer(pendingLayerRef.current); } catch {} pendingLayerRef.current = null; }

      const latlngs = paths.map(p => [p.lat, p.lng]);
      const polygon = window.L.polygon(latlngs, { color: "#3486cf", fillColor: "#3486cf", fillOpacity: 0.15, weight: 2 });
      polygon.addTo(mapRef.current);
      pendingLayerRef.current = polygon;
      try { mapRef.current.fitBounds(latlngs, { padding: [40, 40], maxZoom: 12 }); } catch {}

      const name = (r.display_name || "").split(",")[0]?.trim() || "Service area";
      setPendingPaths(paths);
      setEditing({ isNew: true, paths, name });
      setDrawingMode(false);
    } catch {
      showMsg("Couldn't create that area. Try again or draw it manually.", "warn");
    } finally {
      setCreatingArea(false);
    }
  }

  // ── Adjust pins: drag a saved zone's vertices on the map ────────────────────
  function startShapeEdit(zone) {
    setEditing(null);
    if (!window.L || !mapRef.current) return;
    if (isMobile) setActiveTab("map");
    const map = mapRef.current;
    const paths = (zone.paths || []).map(p => ({ lat: p.lat, lng: p.lng }));
    if (paths.length < 3) return;
    shapePathsRef.current = paths;
    const color = zone.type === "exclude" ? "#EF4444" : (zone.color || "#3486cf");
    const poly = window.L.polygon(paths.map(p => [p.lat, p.lng]), { color, fillColor: color, fillOpacity: 0.15, weight: 2, dashArray: "5 4" }).addTo(map);
    shapePolyRef.current = poly;
    shapeMarkersRef.current = paths.map((p, i) => {
      const m = window.L.marker([p.lat, p.lng], {
        draggable: true,
        icon: window.L.divIcon({ className: "", iconSize: [16, 16], iconAnchor: [8, 8],
          html: `<div style="width:16px;height:16px;border-radius:50%;background:#fff;border:3px solid ${color};box-shadow:0 1px 4px rgba(0,0,0,0.35);cursor:grab"></div>` }),
      }).addTo(map);
      m.on("drag", (e) => {
        const ll = e.target.getLatLng();
        shapePathsRef.current[i] = { lat: ll.lat, lng: ll.lng };
        shapePolyRef.current?.setLatLngs(shapePathsRef.current.map(q => [q.lat, q.lng]));
      });
      return m;
    });
    setTimeout(() => { try { map.invalidateSize(); } catch {} ; try { map.fitBounds(paths.map(p => [p.lat, p.lng]), { padding: [70, 70], maxZoom: 14 }); } catch {} }, 120);
    setShapeEditing(zone);
  }

  function teardownShapeEdit() {
    const map = mapRef.current;
    shapeMarkersRef.current.forEach(m => { try { map?.removeLayer(m); } catch {} });
    shapeMarkersRef.current = [];
    if (shapePolyRef.current) { try { map?.removeLayer(shapePolyRef.current); } catch {} shapePolyRef.current = null; }
    shapePathsRef.current = [];
  }

  async function saveShapeEdit() {
    const zone  = shapeEditing;
    const paths = shapePathsRef.current.map(p => ({ lat: p.lat, lng: p.lng }));
    try {
      const token = await auth.currentUser.getIdToken();
      await fetch(`/api/dashboard/service-areas/${zone.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ paths }),
      });
      setZones(prev => prev.map(z => z.id === zone.id ? { ...z, paths } : z));
      showMsg("Boundary updated.", "success");
    } catch { showMsg("Couldn't save the boundary.", "warn"); }
    teardownShapeEdit();
    setShapeEditing(null);
  }

  function cancelShapeEdit() { teardownShapeEdit(); setShapeEditing(null); }

  async function saveZone(formData) {
    const token   = await auth.currentUser.getIdToken();
    const isNew   = editing?.isNew;
    const paths   = editing?.paths || pendingPaths || [];
    const payload = { ...formData, paths };

    if (isNew) {
      const res  = await fetch("/api/dashboard/service-areas", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      setZones(prev => [...prev, data.zone]);
      if (data.zone?.id) setSelectedId(data.zone.id);
      if (pendingLayerRef.current && mapRef.current) {
        try { mapRef.current.removeLayer(pendingLayerRef.current); } catch {}
        pendingLayerRef.current = null;
      }
    } else {
      await fetch(`/api/dashboard/service-areas/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      setZones(prev => prev.map(z => z.id === editing.id ? { ...z, ...payload } : z));
    }

    setPendingPaths(null);
    setEditing(null);
    showMsg("Zone saved.", "success");
  }

  async function deleteZone() {
    if (!editing?.id) { cancelDrawing(); return; }
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/service-areas/${editing.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    setZones(prev => prev.filter(z => z.id !== editing.id));
    if (selectedId === editing.id) setSelectedId(null);
    setEditing(null);
    showMsg("Zone deleted.", "success");
  }

  function showMsg(text, type = "success") {
    setMsg({ text, type });
    setTimeout(() => setMsg({ text: "", type: "success" }), 3500);
  }

  // Downsample a dense GeoJSON ring so a zone stays light to render/edit.
  function ringToPaths(ring) {
    const MAX = 150;
    const step = Math.max(1, Math.floor(ring.length / MAX));
    return ring.filter((_, i) => i % step === 0).map(([lng, lat]) => ({ lat, lng }));
  }

  // Step 1 of import: parse + validate the file, then show a confirmation preview.
  // Nothing is written to the account until the user confirms.
  async function handleGeoJSONFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let geojson;
    try {
      geojson = JSON.parse(await file.text());
    } catch {
      setImportPreview({ fileName: file.name, error: "This file isn't valid JSON. Export a .geojson or .json file and try again." });
      return;
    }

    const raw = geojson?.type === "FeatureCollection"
      ? (geojson.features || [])
      : (geojson?.type === "Feature" ? [geojson] : (geojson?.type ? [{ type: "Feature", geometry: geojson, properties: {} }] : []));

    const features = [];
    raw.forEach((f, i) => {
      const g = f?.geometry || f;
      if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return;
      let ring = null;
      if (g.type === "Polygon") ring = g.coordinates?.[0];
      else ring = (g.coordinates || []).map(p => p?.[0]).filter(Boolean).sort((a, b) => b.length - a.length)[0];
      if (!Array.isArray(ring) || ring.length < 3) return;
      // Drop the GeoJSON closing point if present (first === last).
      const open = ring.length > 1 && ring[0]?.[0] === ring[ring.length - 1]?.[0] && ring[0]?.[1] === ring[ring.length - 1]?.[1]
        ? ring.slice(0, -1) : ring;
      const paths = ringToPaths(open).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      if (paths.length < 3) return;
      features.push({
        name: (f?.properties?.name || f?.properties?.NAME || `Imported Zone ${features.length + 1}`).toString().slice(0, 80),
        paths,
        color: ZONE_COLORS[features.length % ZONE_COLORS.length],
      });
    });

    if (!features.length) {
      setImportPreview({ fileName: file.name, error: "No polygon boundaries were found in this file. Service areas must be GeoJSON Polygon or MultiPolygon features." });
      return;
    }
    setImportPreview({ fileName: file.name, features });
  }

  // Step 2 of import: write the confirmed zones. Always creates NEW zones —
  // existing zones are never overwritten.
  async function confirmImport() {
    const features = importPreview?.features || [];
    if (!features.length) return;
    setImporting(true);
    try {
      const token = await auth.currentUser.getIdToken();
      let count = 0;
      const added = [];
      for (const f of features) {
        const res = await fetch("/api/dashboard/service-areas", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ name: f.name, type: "include", color: f.color, paths: f.paths, assignedTo: [], notes: "" }),
        });
        if (res.ok) { const data = await res.json(); added.push(data.zone); count++; }
      }
      if (added.length) setZones(prev => [...prev, ...added]);
      showMsg(`Imported ${count} zone${count !== 1 ? "s" : ""} from ${importPreview.fileName}.`, "success");
    } catch {
      showMsg("Failed to import. Please try again.", "warn");
    }
    setImporting(false);
    setImportPreview(null);
  }

  // ── Derived zone lists ──────────────────────────────────────────────────────
  const byPhotog = filterPhotog === "all" ? zones : zones.filter(z => z.assignedTo?.includes(filterPhotog));
  const q = zoneQuery.trim().toLowerCase();
  const searched = q
    ? byPhotog.filter(z => (z.name || "").toLowerCase().includes(q) || (z.notes || "").toLowerCase().includes(q))
    : byPhotog;
  const sortedVisibleZones = [...searched].sort((a, b) => {
    if (a.type === b.type) return (a.name || "").localeCompare(b.name || "");
    return a.type === "include" ? -1 : 1;
  });
  const selectedZone = zones.find(z => z.id === selectedId) || null;
  const includeCount = zones.filter(z => z.type !== "exclude").length;
  const excludeCount = zones.filter(z => z.type === "exclude").length;

  const mapFull = isMobile && (drawingMode || !!shapeEditing);

  // ── Small building blocks ───────────────────────────────────────────────────

  function ZoneRow({ zone }) {
    const dotColor  = zone.type === "exclude" ? "#EF4444" : (zone.color || "#3B82F6");
    const assigned  = (zone.assignedTo || []).map(uid => assignableMembers.find(m => m.id === uid)).filter(Boolean);
    const isExclude = zone.type === "exclude";
    return (
      <button type="button" onClick={() => (isMobile ? selectZone(zone) : selectZone(zone))}
        className={`sa-row${selectedId === zone.id ? " sel" : ""}`}
        style={{ opacity: isExclude ? 0.95 : 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: "50%", background: dotColor, flexShrink: 0, display: "inline-block" }} />
          <span style={{ fontSize: 13.5, fontWeight: 600, color: "#0F172A", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{zone.name}</span>
          <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, letterSpacing: "0.03em", textTransform: "uppercase", padding: "2px 7px", borderRadius: 999, background: isExclude ? "#FEE2E2" : "#E6F4EA", color: isExclude ? "#DC2626" : "#067647" }}>
            {isExclude ? "Excluded" : "Service"}
          </span>
        </div>
        <div style={{ marginLeft: 18 }}>
          {assigned.length > 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <div style={{ display: "flex" }}>
                {assigned.slice(0, 4).map((m, i) => (
                  <div key={m.id} title={m.name}
                    style={{ width: 20, height: 20, borderRadius: "50%", background: m.color || "#6B7280", color: "#fff", fontSize: 9, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", border: "1.5px solid #fff", marginLeft: i > 0 ? -6 : 0, zIndex: assigned.length - i, position: "relative" }}>
                    {m.name?.[0]?.toUpperCase()}
                  </div>
                ))}
              </div>
              <span style={{ fontSize: 11, color: "#9CA3AF" }}>{assigned.length} photographer{assigned.length !== 1 ? "s" : ""}</span>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 11, color: "#9CA3AF", fontStyle: "italic" }}>Unassigned</p>
          )}
          {zone.notes && (
            <p style={{ margin: "6px 0 0", fontSize: 11.5, color: "#9CA3AF", fontStyle: "italic", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {zone.notes}
            </p>
          )}
        </div>
      </button>
    );
  }

  function SelectedDetail({ zone }) {
    const isExclude = zone.type === "exclude";
    const dotColor  = isExclude ? "#EF4444" : (zone.color || "#3B82F6");
    const assigned  = (zone.assignedTo || []).map(uid => assignableMembers.find(m => m.id === uid)).filter(Boolean);
    const canReshape = (zone.paths?.length || 0) >= 3;
    return (
      <div style={{ background: "#fff", border: "1px solid #3486cf", borderRadius: 14, boxShadow: "0 6px 18px rgba(52,134,207,0.12)", padding: 14, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
          <span style={{ width: 12, height: 12, borderRadius: "50%", background: dotColor, flexShrink: 0, marginTop: 4 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#0F172A", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{zone.name}</p>
            <span style={{ display: "inline-block", marginTop: 4, fontSize: 10.5, fontWeight: 700, letterSpacing: "0.03em", textTransform: "uppercase", padding: "2px 8px", borderRadius: 999, background: isExclude ? "#FEE2E2" : "#E6F4EA", color: isExclude ? "#DC2626" : "#067647" }}>
              {isExclude ? "Excluded Area" : "Service Area"}
            </span>
          </div>
          <button onClick={() => setSelectedId(null)} title="Clear selection"
            style={{ width: 26, height: 26, borderRadius: 7, border: "none", background: "transparent", color: "#9CA3AF", fontSize: 17, lineHeight: 1, cursor: "pointer", flexShrink: 0 }}>×</button>
        </div>

        <div style={{ marginTop: 12 }}>
          <p style={{ margin: "0 0 6px", fontSize: 10.5, fontWeight: 700, color: "#9CA3AF", textTransform: "uppercase", letterSpacing: "0.06em" }}>Photographers</p>
          {assigned.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {assigned.map(m => {
                const fee = zone.feeByPhotographer?.[m.id];
                return (
                  <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div style={{ width: 22, height: 22, borderRadius: "50%", background: m.color || "#6B7280", color: "#fff", fontSize: 10, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      {m.name?.[0]?.toUpperCase()}
                    </div>
                    <span style={{ fontSize: 13, color: "#0F172A", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.name}</span>
                    {fee !== undefined && fee !== "" && Number(fee) > 0 && (
                      <span style={{ fontSize: 12, fontWeight: 600, color: "#475569", flexShrink: 0 }}>${Number(fee).toLocaleString()} travel</span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 12.5, color: "#9CA3AF", fontStyle: "italic" }}>No photographers assigned yet.</p>
          )}
          {zone.notes && (
            <p style={{ margin: "10px 0 0", fontSize: 12, color: "#6B7280", lineHeight: 1.5 }}>{zone.notes}</p>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          {isMobile && canReshape && (
            <button onClick={() => showZoneOnMap(zone)}
              style={{ flex: "1 1 auto", height: 40, padding: "0 12px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
              Show on map
            </button>
          )}
          {canReshape && (
            <button onClick={() => startShapeEdit(zone)}
              style={{ flex: "1 1 auto", height: 40, padding: "0 12px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}
              onMouseEnter={e => e.currentTarget.style.borderColor = "#C7D2E8"}
              onMouseLeave={e => e.currentTarget.style.borderColor = "#E9ECF0"}>
              Edit boundary
            </button>
          )}
          <button onClick={() => setEditing(zone)}
            style={{ flex: "1 1 auto", height: 40, padding: "0 12px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            onMouseEnter={e => e.currentTarget.style.background = "#2a6dab"}
            onMouseLeave={e => e.currentTarget.style.background = "#3486cf"}>
            Manage zone
          </button>
        </div>
      </div>
    );
  }

  // The zone management rail (shared by desktop column + mobile Zones tab).
  const RailContent = (
    <>
      {/* Filter + search */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
        {assignableMembers.length > 0 && (
          <select className="sa-select" value={filterPhotog} onChange={e => setFilterPhotog(e.target.value)} aria-label="Filter zones by photographer">
            <option value="all">All photographers</option>
            {assignableMembers.map(m => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        )}
        <div style={{ position: "relative" }}>
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" strokeWidth="2" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)" }}>
            <circle cx="11" cy="11" r="8"/><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35"/>
          </svg>
          <input className="sa-search" type="text" value={zoneQuery} onChange={e => setZoneQuery(e.target.value)} placeholder="Search zones…" aria-label="Search zones" />
        </div>
      </div>

      {selectedZone && <SelectedDetail zone={selectedZone} />}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <p style={{ fontSize: 11, fontWeight: 700, color: "#9CA3AF", textTransform: "uppercase", letterSpacing: "0.08em", margin: 0 }}>
          {sortedVisibleZones.length} zone{sortedVisibleZones.length !== 1 ? "s" : ""}
        </p>
        {!loading && zones.length > 0 && (
          <span style={{ fontSize: 11, color: "#9CA3AF" }}>{includeCount} service · {excludeCount} excluded</span>
        )}
      </div>

      {loading && (
        <div className="flex justify-center py-8">
          <div className="w-4 h-4 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
        </div>
      )}

      {!loading && sortedVisibleZones.length === 0 && (
        <div style={{ border: "1.5px dashed #E9ECF0", borderRadius: 14, padding: "32px 16px", textAlign: "center" }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: "#EEF4FA", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 12px" }}>
            <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="#3486cf" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
            </svg>
          </div>
          <p style={{ fontSize: 13, fontWeight: 600, color: "#6B7280", margin: 0 }}>
            {zoneQuery ? "No zones match your search." : filterPhotog === "all" ? "No zones yet." : "No zones for this photographer."}
          </p>
          <p style={{ fontSize: 12, color: "#9CA3AF", marginTop: 4 }}>
            {zoneQuery ? "Try a different name." : filterPhotog === "all" ? 'Tap "Draw New Zone" to start.' : "Draw a zone and assign them to it."}
          </p>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {sortedVisibleZones.map(zone => <ZoneRow key={zone.id} zone={zone} />)}
      </div>
    </>
  );

  // Top-right map controls (zoom + fit all).
  const MapControls = (
    <div style={{ position: "absolute", top: 14, right: 14, display: "flex", flexDirection: "column", gap: 6, zIndex: 1001 }}>
      <button title="Fit all zones" aria-label="Fit all zones" className="sa-ctrlbtn" onClick={() => fitAllZones(true)}>
        <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V6a2 2 0 012-2h2M4 16v2a2 2 0 002 2h2m8-16h2a2 2 0 012 2v2m-4 12h2a2 2 0 002-2v-2" />
        </svg>
      </button>
      <button title="Zoom in" aria-label="Zoom in" className="sa-ctrlbtn" onClick={() => mapRef.current?.zoomIn()}>
        <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m6-6H6" />
        </svg>
      </button>
      <button title="Zoom out" aria-label="Zoom out" className="sa-ctrlbtn" onClick={() => mapRef.current?.zoomOut()}>
        <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M18 12H6" />
        </svg>
      </button>
    </div>
  );

  const MapCard = (
    <div className={`sa-map-card${mapFull ? " sa-full" : ""}`}>
      {!mapsReady && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2 }}>
          <div className="w-5 h-5 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
        </div>
      )}

      <AddressSearch mapRef={mapRef} mapReady={mapInitialized} onUseArea={createAreaFromResult} creatingArea={creatingArea} />
      {mapInitialized && MapControls}

      <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

      {/* Drawing toolbar (bottom-center, above the support launcher) */}
      {drawingMode && (
        <div className="sa-mapbar">
          <span style={{ fontSize: 13, color: "rgba(255,255,255,0.9)", lineHeight: 1.35 }}>
            {drawVertCount < 3
              ? `Tap the map to place points. (${drawVertCount} placed)`
              : `${drawVertCount} points — tap the first point to close.`}
          </span>
          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            <button onClick={cancelDrawing}
              style={{ fontSize: 13, color: "rgba(255,255,255,0.75)", background: "transparent", border: "1px solid rgba(255,255,255,0.22)", borderRadius: 8, padding: "7px 12px", cursor: "pointer" }}>
              Cancel
            </button>
            {drawVertCount >= 3 && (
              <button onClick={() => finishDrawRef.current?.()}
                style={{ fontSize: 13, fontWeight: 600, color: "#101317", background: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", cursor: "pointer" }}>
                Finish
              </button>
            )}
          </div>
        </div>
      )}

      {/* Adjust-pins toolbar */}
      {shapeEditing && (
        <div className="sa-mapbar">
          <span style={{ fontSize: 13, color: "rgba(255,255,255,0.9)", lineHeight: 1.35 }}>
            Drag the dots to reshape <strong>{shapeEditing.name}</strong>
          </span>
          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            <button onClick={cancelShapeEdit}
              style={{ fontSize: 13, color: "rgba(255,255,255,0.75)", background: "transparent", border: "1px solid rgba(255,255,255,0.22)", borderRadius: 8, padding: "7px 12px", cursor: "pointer" }}>
              Cancel
            </button>
            <button onClick={saveShapeEdit}
              style={{ fontSize: 13, fontWeight: 600, color: "#101317", background: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", cursor: "pointer" }}>
              Save shape
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="p-4 sm:p-6">
      <style dangerouslySetInnerHTML={{ __html: SA_CSS }} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
        <div>
          <h1 className="page-title">Service Areas</h1>
          <p style={{ fontSize: 13, color: "#6B7280", marginTop: 4 }}>Map the zones you cover, assign photographers, and set per-zone travel fees.</p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {isOwnerOrAdmin && (
            <>
              <input ref={fileInputRef} type="file" accept=".json,.geojson" style={{ display: "none" }} onChange={handleGeoJSONFile} />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={importing || !mapInitialized}
                style={{ height: 40, padding: "0 14px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 10, fontSize: 13, fontWeight: 500, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, opacity: importing || !mapInitialized ? 0.5 : 1 }}
                onMouseEnter={e => { if (!importing && mapInitialized) e.currentTarget.style.borderColor = "#C7D2E8"; }}
                onMouseLeave={e => e.currentTarget.style.borderColor = "#E9ECF0"}>
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
                <span className="hidden xs:inline sm:inline">{importing ? "Importing…" : "Import GeoJSON"}</span>
              </button>
            </>
          )}
          {!drawingMode ? (
            <button onClick={startDrawing} disabled={!mapInitialized}
              style={{ height: 40, padding: "0 16px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: !mapInitialized ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", gap: 6, opacity: !mapInitialized ? 0.5 : 1 }}
              onMouseEnter={e => { if (mapInitialized) e.currentTarget.style.background = "#2a6dab"; }}
              onMouseLeave={e => e.currentTarget.style.background = "#3486cf"}>
              <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              Draw New Zone
            </button>
          ) : (
            <button onClick={cancelDrawing}
              style={{ height: 40, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 10, fontSize: 13, fontWeight: 500, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
              Cancel Drawing
            </button>
          )}
        </div>
      </div>

      {/* Toast */}
      {msg.text && (
        <div style={{ padding: "9px 16px", borderRadius: 10, marginBottom: 14, fontSize: 13, background: msg.type === "warn" ? "#FEF3C7" : "#ECFDF5", border: `1px solid ${msg.type === "warn" ? "#FDE68A" : "#A7F3D0"}`, color: msg.type === "warn" ? "#92400E" : "#059669" }}>
          {msg.text}
        </div>
      )}

      {/* Mobile-only tab switch — desktop shows the map and rail side by side, so no tabs there. */}
      {isMobile && !mapFull && (
      <div style={{ display: "flex", gap: 4, padding: 4, background: "#F1F5F9", borderRadius: 12, marginBottom: 14 }}>
        <button className={`sa-tab${activeTab === "map" ? " on" : ""}`} onClick={() => setActiveTab("map")}>
          <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
          </svg>
          Map
        </button>
        <button className={`sa-tab${activeTab === "zones" ? " on" : ""}`} onClick={() => setActiveTab("zones")}>
          <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          Zones{zones.length > 0 ? ` (${zones.length})` : ""}
        </button>
      </div>
      )}

      {/* Body: map + rail. Two columns at lg+, tabbed single column below. */}
      <div className="lg:grid lg:gap-5" style={{ gridTemplateColumns: "minmax(0,1fr) 320px", alignItems: "start" }}>
        <div className={`${mapFull ? "block" : activeTab === "map" ? "block" : "hidden"} lg:block`}>
          {MapCard}
        </div>
        <div className={`${activeTab === "zones" ? "block" : "hidden"} lg:block`} style={{ display: mapFull ? "none" : undefined }}>
          {RailContent}
        </div>
      </div>

      {editing && (
        <ZoneModal
          zone={editing.isNew ? (editing.name ? { name: editing.name } : null) : editing}
          teamMembers={assignableMembers}
          onSave={saveZone}
          onDelete={deleteZone}
          onClose={cancelDrawing}
          onAdjustShape={startShapeEdit}
        />
      )}

      <ImportPreviewModal
        preview={importPreview}
        importing={importing}
        onConfirm={confirmImport}
        onCancel={() => setImportPreview(null)}
      />
    </div>
  );
}
