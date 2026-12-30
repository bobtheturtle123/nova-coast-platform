"use client";

import { useEffect, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import ListingDomainPanel from "@/components/dashboard/ListingDomainPanel";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import WorkflowStatusBadge from "@/components/WorkflowStatusBadge";
import { resolveWorkflowStatus } from "@/lib/workflowStatus";
import { getAppUrl } from "@/lib/appUrl";
import WeatherWidget from "@/components/dashboard/WeatherWidget";
import { useTenantSettings, formatCurrency } from "@/lib/TenantSettingsContext";
import { useDashboardPermissions } from "@/lib/dashboardPermissions";
import { isDemo, getDemoListingDetail, DEMO_VIEW_ONLY_MESSAGE } from "@/lib/demoData";
import BrochureImagePicker from "@/components/brochure/BrochureImagePicker";
import { galleryCoverUrl } from "@/lib/galleryCover";
import { collectedCentsFromActivity } from "@/lib/collectedFromLedger";

// ─── Listing Overview design system ──────────────────────────────────────────
// A single, consistent visual language for the Overview tab: shared card frame,
// tinted section header (icon + title + right-aligned actions), and a typography
// scale. Centralising these keeps every section reading as one interface.
const OV = {
  pageBg:        "#F0F3F7", // workspace page background (slightly cooler/deeper for card lift)
  cardBg:        "#FFFFFF", // prototype --paper
  headerBg:      "#FAFBFD", // prototype .sectionfoot/.note background
  cardBorder:    "#DCE2EA", // panel borders / metric separators (AA-visible boundary)
  divider:       "#E4E8EF", // inner section dividers
  text:          "#101828", // primary ink — headings, address, emphasised values
  value:         "#172033", // field values / primary information
  textSecondary: "#344054", // field labels, standard body text
  textMuted:     "#475467", // supporting descriptions (still AA on white)
  blue:          "#287DB8", // brand blue — active tabs, solid primary buttons
  link:          "#146BA3", // interactive text links (AA 5.7:1 on white)
  green:         "#087F5B", // prototype --green
  greenBg:       "#E8F8EF", // prototype --green-bg
  amber:         "#A45B0A", // prototype --amber
  amberBg:       "#FFF4DF", // prototype --amber-bg
};

// 18px Lucide-style outline icons, rendered in brand blue for section headers.
function SectionIcon({ name, color = OV.blue, size = 18 }) {
  const paths = {
    users: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    calendar: (
      <>
        <rect width="18" height="18" x="3" y="4" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </>
    ),
    creditCard: (
      <>
        <rect width="20" height="14" x="2" y="5" rx="2" />
        <path d="M2 10h20" />
      </>
    ),
    images: (
      <>
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <circle cx="9" cy="9" r="2" />
        <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
      </>
    ),
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
      {paths[name]}
    </svg>
  );
}

// Section header matching the prototype's `.sectionhead`: title + right-aligned
// actions on the white panel, divided by a hairline bottom border. No icon and
// no tinted fill — the prototype keeps these headers flat. `icon` is accepted
// for call-site compatibility but intentionally not rendered.
function OvHeader({ icon, title, children }) {
  return (
    <div className="flex items-center justify-between gap-2.5 border-b"
      style={{ padding: "15px 20px", borderColor: OV.divider }}>
      <h2 className="truncate" style={{ fontSize: 16, fontWeight: 650, color: OV.text, letterSpacing: "-0.2px" }}>{title}</h2>
      {children && <div className="flex items-center gap-4 flex-shrink-0" style={{ margin: "-3px 0" }}>{children}</div>}
    </div>
  );
}

// Shared styles matching the prototype: `.label` (12px/550 muted), field values,
// and `.linkbtn`/header action links (12px/600 blue).
const ovLabel = { fontSize: 13, fontWeight: 500, color: OV.textSecondary };
const ovValue = { fontSize: 15, fontWeight: 600, color: OV.value };
const ovAction = { fontSize: 14, fontWeight: 600, color: OV.link };

// Compact, accessible field-visibility toggle for the Property Site editor.
// Replaces the tiny 10px "Shown/Hidden" text pills with an eye / eye-off icon
// plus a readable label and a real ARIA pressed state + descriptive title.
function VisToggle({ hidden, onClick, labelFor = "" }) {
  const suffix = labelFor ? ` ${labelFor}` : "";
  return (
    <button type="button" onClick={onClick} aria-pressed={!hidden}
      title={hidden ? `Hidden from the property website — click to show${suffix}` : `Shown on the property website — click to hide${suffix}`}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold transition-colors"
      style={hidden ? { color: "#64748B", background: "#F1F3F7" } : { color: "#176FAA", background: "rgba(23,111,170,0.10)" }}>
      {hidden ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
          <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
          <line x1="2" x2="22" y1="2" y2="22" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )}
      {hidden ? "Hidden" : "Shown"}
    </button>
  );
}

// ─── Agent Image Field (upload file OR paste URL) ────────────────────────────
function AgentImageField({ label, value, onChange, folder, placeholder, hint, preview }) {
  const [mode,       setMode]       = useState("url");   // "url" | "upload"
  const [uploading,  setUploading]  = useState(false);
  const [uploadErr,  setUploadErr]  = useState("");
  const fileRef = useRef(null);

  async function handleFile(file) {
    if (!file) return;
    setUploading(true);
    setUploadErr("");
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/dashboard/upload-image", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ fileName: file.name, fileType: file.type, folder }),
      });
      if (!res.ok) { setUploadErr("Upload failed. Check storage config."); return; }
      const { uploadUrl, publicUrl } = await res.json();
      await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
      onChange(publicUrl);
    } catch {
      setUploadErr("Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <label className="label-field">{label}</label>
        <div className="flex gap-3 text-xs">
          <button type="button" onClick={() => setMode("url")}
            className={`transition-colors ${mode === "url" ? "text-[#287db8] font-semibold" : "text-gray-400 hover:text-gray-600"}`}>
            Paste URL
          </button>
          <button type="button" onClick={() => setMode("upload")}
            className={`transition-colors ${mode === "upload" ? "text-[#287db8] font-semibold" : "text-gray-400 hover:text-gray-600"}`}>
            Upload File
          </button>
        </div>
      </div>

      <div className="flex items-start gap-3">
        {/* Preview */}
        {value ? (
          preview === "circle" ? (
            <img src={value} alt={label} className="w-12 h-12 rounded-full object-cover ring-2 ring-gray-100 flex-shrink-0" />
          ) : (
            <img src={value} alt={label} className="h-12 max-w-[120px] object-contain rounded border border-gray-100 bg-gray-50 p-1 flex-shrink-0" />
          )
        ) : (
          <div className={`flex-shrink-0 bg-gray-100 rounded flex items-center justify-center text-gray-400 ${preview === "circle" ? "w-12 h-12 rounded-full" : "h-12 w-20"}`}>
            <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
        )}

        <div className="flex-1">
          {mode === "url" ? (
            <input
              type="url"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              className="input-field w-full text-sm"
            />
          ) : (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="w-full border-2 border-dashed border-gray-200 rounded-xl py-3 text-sm text-gray-500 hover:border-[#287db8]/30 hover:text-[#287db8] transition-colors disabled:opacity-50">
                {uploading ? "Uploading…" : value ? "Replace image" : "Click to choose image"}
              </button>
              {uploadErr && <p className="text-xs text-red-500 mt-1">{uploadErr}</p>}
            </>
          )}
          {value && (
            <button type="button" onClick={() => onChange("")}
              className="text-xs text-gray-400 hover:text-red-500 transition-colors mt-1">
              Remove
            </button>
          )}
        </div>
      </div>
      {hint && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
    </div>
  );
}

// ─── Additional Agents editor (co-clients on the order) ──────────────────────
// Edits the booking's `additionalClients`. Each saved agent receives the booking
// update emails and their own portal/gallery access (server-side co-client
// treatment). Separate from the property-website "Listing Agents" branding card.
// Predictive text input with a customer-suggestion dropdown. Mirrors the
// AutocompleteInput used in the new-booking form so additional-agent fields
// autofill from the same customer list.
function AutocompleteField({ value, onChange, onPick, suggestions = [], placeholder, type = "text" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    function close(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const q = (value || "").toLowerCase();
  const filtered = suggestions
    .filter(Boolean)
    .filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q)
    .slice(0, 8);
  return (
    <div ref={ref} className="relative">
      <input
        type={type}
        value={value || ""}
        placeholder={placeholder}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        autoComplete="off"
        className="input-field w-full text-sm"
      />
      {open && filtered.length > 0 && (
        <ul className="absolute z-50 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
          {filtered.map((s, i) => (
            <li
              key={i}
              onMouseDown={(e) => { e.preventDefault(); onPick ? onPick(s) : onChange(s); setOpen(false); }}
              className="px-3 py-2 text-sm hover:bg-[#287db8]/10 cursor-pointer text-[#0F172A] truncate"
            >
              {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AdditionalAgentsEditor({ value, onSave, saving, disabled, agents = [], onSaveCustomer, hideReadonly = false, open, onClose }) {
  // `open`/`onClose` make the form controllable from the parent (so the trigger
  // can live in the section header). Falls back to internal state when
  // uncontrolled. `hideReadonly` suppresses the built-in list/heading entirely —
  // the parent renders the agents inline beside the primary client instead.
  const controlled = open !== undefined;
  const [internalEditing, setInternalEditing] = useState(false);
  const editing = controlled ? open : internalEditing;
  const setEditing = (v) => { if (controlled) { if (!v) onClose?.(); } else { setInternalEditing(v); } };
  const [rows,    setRows]    = useState(() => (Array.isArray(value) ? value.map((a) => ({ ...a })) : []));
  const [savingRow, setSavingRow] = useState(-1);
  const [savedRows, setSavedRows] = useState({}); // idx -> true once saved to customers this session

  // When opened by the parent (controlled), seed the editable rows from the
  // current saved value, mirroring uncontrolled begin().
  useEffect(() => {
    if (controlled && open) {
      setRows(Array.isArray(value) ? value.map((a) => ({ ...a })) : []);
      setSavedRows({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlled, open]);

  const nameSuggestions  = agents.map((a) => a.name).filter(Boolean);
  const emailSuggestions = agents.map((a) => a.email).filter(Boolean);
  const isKnown = (email) => agents.some((a) => (a.email || "").toLowerCase() === (email || "").trim().toLowerCase());

  function begin() {
    setRows(Array.isArray(value) ? value.map((a) => ({ ...a })) : []);
    setSavedRows({});
    setEditing(true);
  }
  function update(idx, field, v) {
    setRows((r) => { const next = [...r]; next[idx] = { ...next[idx], [field]: v }; return next; });
  }
  // Autofill name/email/phone from the matched customer when a suggestion is picked.
  function pickByName(idx, name) {
    const a = agents.find((x) => x.name === name);
    setRows((r) => {
      const next = [...r];
      next[idx] = a
        ? { name: a.name || "", email: a.email || "", phone: a.phone || "" }
        : { ...next[idx], name };
      return next;
    });
  }
  function pickByEmail(idx, email) {
    const a = agents.find((x) => x.email === email);
    setRows((r) => {
      const next = [...r];
      next[idx] = a
        ? { name: a.name || next[idx]?.name || "", email: a.email || "", phone: a.phone || next[idx]?.phone || "" }
        : { ...next[idx], email };
      return next;
    });
  }
  function add()    { setRows((r) => [...r, { name: "", email: "", phone: "" }]); }
  function remove(idx) { setRows((r) => r.filter((_, i) => i !== idx)); }
  async function saveCustomerRow(idx) {
    const r = rows[idx];
    if (!r?.email || !onSaveCustomer) return;
    setSavingRow(idx);
    const ok = await onSaveCustomer({ name: r.name, email: r.email, phone: r.phone });
    setSavingRow(-1);
    if (ok) setSavedRows((s) => ({ ...s, [idx]: true }));
  }
  async function save() {
    const clean = rows
      .map((r) => ({ name: (r.name || "").trim(), email: (r.email || "").trim(), phone: (r.phone || "").trim() }))
      .filter((r) => r.email);
    await onSave(clean);
    setEditing(false);
  }

  const saved = Array.isArray(value) ? value.filter((a) => a?.email) : [];

  // Parent-driven, form-only mode: no heading, no read-only list, no empty
  // helper text. Renders nothing until opened, then just the editing form.
  if (hideReadonly) {
    if (!editing) return null;
    return (
      <div className="mt-3 pt-3 border-t border-gray-100">
        <p className="text-[12px] font-semibold text-[#0F172A] mb-2">Additional agents</p>
        <div className="space-y-2.5">
          {rows.map((r, idx) => {
            const known      = isKnown(r.email);
            const wasSaved   = savedRows[idx];
            const canSave    = !!(r.email || "").trim() && !known && !wasSaved && !!onSaveCustomer;
            return (
              <div key={idx} className="rounded-lg border border-gray-100 p-2 space-y-1.5">
                <div className="grid grid-cols-[1fr_auto] gap-1.5 items-start">
                  <AutocompleteField value={r.name} onChange={(v) => update(idx, "name", v)} onPick={(n) => pickByName(idx, n)} suggestions={nameSuggestions} placeholder="Name" />
                  <button type="button" onClick={() => remove(idx)} className="text-gray-400 hover:text-red-500 px-1.5 text-sm mt-1.5" aria-label="Remove agent">✕</button>
                </div>
                <AutocompleteField type="email" value={r.email} onChange={(v) => update(idx, "email", v)} onPick={(e) => pickByEmail(idx, e)} suggestions={emailSuggestions} placeholder="agent@example.com" />
                <input type="tel" value={r.phone || ""} onChange={(e) => update(idx, "phone", e.target.value)} className="input-field w-full text-sm" placeholder="Phone (optional)" />
                <div className="flex items-center gap-2 min-h-[20px]">
                  {known ? <span className="text-[11px] font-semibold text-green-600">✓ In customers</span>
                    : wasSaved ? <span className="text-[11px] font-semibold text-green-600">✓ Saved to customers</span>
                    : canSave ? <button type="button" onClick={() => saveCustomerRow(idx)} disabled={savingRow === idx} className="text-[11px] font-semibold text-[#287db8] hover:underline disabled:opacity-50">{savingRow === idx ? "Saving…" : "+ Save to customers"}</button>
                    : null}
                </div>
              </div>
            );
          })}
          <button type="button" onClick={add} className="text-xs text-[#287db8] font-semibold">+ Add agent</button>
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={save} disabled={saving} className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white bg-[#287db8] hover:opacity-90 disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
            <button type="button" onClick={() => setEditing(false)} className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50">Cancel</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3.5 pt-3.5 border-t border-gray-100">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Additional Agents</span>
        {!editing && !disabled && (
          <button onClick={begin} className="text-xs text-[#287db8] font-semibold">
            {saved.length ? "Edit" : "+ Add"}
          </button>
        )}
      </div>

      {!editing ? (
        saved.length === 0 ? (
          <p className="text-xs text-gray-400">No additional agents. Add co-listing agents to share booking emails and gallery access.</p>
        ) : (
          <div className="space-y-2">
            {saved.map((a, i) => (
              <div key={i} className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full flex items-center justify-center text-white font-bold flex-shrink-0 text-[11px]" style={{ background: "#7c93a8" }}>
                  {(a.name || a.email || "?").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  {a.name && <p className="font-semibold text-[#0F172A] text-[13px] truncate">{a.name}</p>}
                  <p className="text-gray-500 text-[12px] truncate">{a.email}</p>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {rows.map((r, idx) => {
            const known      = isKnown(r.email);
            const wasSaved   = savedRows[idx];
            const canSave    = !!(r.email || "").trim() && !known && !wasSaved && !!onSaveCustomer;
            return (
              <div key={idx} className="rounded-lg border border-gray-100 p-2 space-y-1.5">
                <div className="grid grid-cols-[1fr_auto] gap-1.5 items-start">
                  <AutocompleteField
                    value={r.name}
                    onChange={(v) => update(idx, "name", v)}
                    onPick={(n) => pickByName(idx, n)}
                    suggestions={nameSuggestions}
                    placeholder="Name"
                  />
                  <button type="button" onClick={() => remove(idx)} className="text-gray-400 hover:text-red-500 px-1.5 text-sm mt-1.5" aria-label="Remove agent">✕</button>
                </div>
                <AutocompleteField
                  type="email"
                  value={r.email}
                  onChange={(v) => update(idx, "email", v)}
                  onPick={(e) => pickByEmail(idx, e)}
                  suggestions={emailSuggestions}
                  placeholder="agent@example.com"
                />
                <input type="tel" value={r.phone || ""} onChange={(e) => update(idx, "phone", e.target.value)}
                  className="input-field w-full text-sm" placeholder="Phone (optional)" />
                <div className="flex items-center gap-2 min-h-[20px]">
                  {known ? (
                    <span className="text-[11px] font-semibold text-green-600">✓ In customers</span>
                  ) : wasSaved ? (
                    <span className="text-[11px] font-semibold text-green-600">✓ Saved to customers</span>
                  ) : canSave ? (
                    <button type="button" onClick={() => saveCustomerRow(idx)} disabled={savingRow === idx}
                      className="text-[11px] font-semibold text-[#287db8] hover:underline disabled:opacity-50">
                      {savingRow === idx ? "Saving…" : "+ Save to customers"}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
          <button type="button" onClick={add} className="text-xs text-[#287db8] font-semibold">+ Add agent</button>
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={save} disabled={saving}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white bg-[#287db8] hover:opacity-90 disabled:opacity-50">
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setEditing(false)}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Date/Time Picker ────────────────────────────────────────────────────────
// Admin reschedule: every 30 minutes across the full day — an admin can schedule
// any time, not just working hours. (The agent-facing booking form keeps its own
// working-hours slots.) The free time input below allows off-grid times too.
const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const ampm = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${i % 2 ? "30" : "00"} ${ampm}`;
});
function timeToVal(label) {
  const [time, ampm] = label.split(" ");
  let [h, m] = time.split(":").map(Number);
  if (ampm === "PM" && h !== 12) h += 12;
  if (ampm === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
}
function valToLabel(val) {
  if (!val) return "";
  const [h, m] = val.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2,"0")} ${ampm}`;
}
// Reliable custom-time entry (discrete selects). A controlled <input type="time">
// can't accept arbitrary minutes — while the time is incomplete the browser
// reports an empty value, which resets the field so the minutes never stick.
// value / onChange use 24-hour "HH:MM".
function TimeSelects({ value, onChange }) {
  const has = /^\d{1,2}:\d{2}$/.test(value || "");
  const h24 = has ? Number(value.split(":")[0]) : null;
  const mm  = has ? value.split(":")[1] : null;
  const mer = h24 == null ? "AM" : (h24 >= 12 ? "PM" : "AM");
  const h12 = h24 == null ? "" : String(h24 % 12 || 12);
  const compose = (nh12, nmm, nmer) => {
    if (!nh12 || nmm == null || nmm === "") return;
    let H = Number(nh12) % 12;
    if (nmer === "PM") H += 12;
    onChange(`${String(H).padStart(2, "0")}:${nmm}`);
  };
  const selCls = "border border-gray-200 rounded-lg text-sm py-1.5 px-2 text-gray-700 bg-white focus:border-[#287db8] focus:outline-none";
  return (
    <div className="flex items-center gap-1.5 mb-2">
      <select className={selCls} value={h12} onChange={(e) => compose(e.target.value, mm ?? "00", mer)}>
        <option value="" disabled>Hr</option>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      <span className="text-gray-400 font-semibold">:</span>
      <select className={selCls} value={mm ?? ""} onChange={(e) => compose(h12 || "12", e.target.value, mer)}>
        <option value="" disabled>Min</option>
        {Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0")).map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
      <select className={selCls} value={mer} onChange={(e) => compose(h12 || "12", mm ?? "00", e.target.value)}>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}

function DateTimePicker({ date, time, onConfirm, onClose }) {
  const today = new Date();
  const initD = date ? new Date(date + "T12:00:00") : today;
  const [viewYear, setViewYear]   = useState(initD.getFullYear());
  const [viewMonth, setViewMonth] = useState(initD.getMonth());
  const [selDate, setSelDate]     = useState(date || "");
  const [selTime, setSelTime]     = useState(time || "");
  const DAYS   = ["Su","Mo","Tu","We","Th","Fr","Sa"];
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const daysInMonth = (y,m) => new Date(y,m+1,0).getDate();
  const firstDow    = (y,m) => new Date(y,m,1).getDay();
  const prevMonth = () => { if (viewMonth===0){setViewYear(y=>y-1);setViewMonth(11);}else setViewMonth(m=>m-1); };
  const nextMonth = () => { if (viewMonth===11){setViewYear(y=>y+1);setViewMonth(0);}else setViewMonth(m=>m+1); };
  const cells = [...Array(firstDow(viewYear,viewMonth)).fill(null), ...Array.from({length:daysInMonth(viewYear,viewMonth)},(_,i)=>i+1)];
  while(cells.length%7!==0) cells.push(null);
  const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
  const ds = (day) => `${viewYear}-${String(viewMonth+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
  return (
    <div className="modal-backdrop" style={{ zIndex: 60 }} onClick={onClose}>
      <div className="modal-card relative w-full max-w-sm" onClick={(e)=>e.stopPropagation()}>
        <div className="p-5">
          <div className="flex items-center justify-between mb-4">
            <button type="button" onClick={prevMonth} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-500">‹</button>
            <p className="font-semibold text-sm text-[#0F172A]">{MONTHS[viewMonth]} {viewYear}</p>
            <button type="button" onClick={nextMonth} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-500">›</button>
          </div>
          <div className="grid grid-cols-7 mb-1">{DAYS.map(d=><div key={d} className="text-center text-xs text-gray-400 py-1">{d}</div>)}</div>
          <div className="grid grid-cols-7 gap-y-1 mb-4">
            {cells.map((day,i)=>{
              if(!day) return <div key={i}/>;
              const s=ds(day), isSel=selDate===s, isToday=s===todayStr, isPast=s<todayStr;
              return <button key={i} type="button" disabled={isPast} onClick={()=>setSelDate(s)}
                className={`w-8 h-8 mx-auto rounded-full text-sm transition-colors ${isSel?"bg-[#287db8] text-white font-semibold":isToday?"border border-[#287db8] text-[#287db8] font-semibold":isPast?"text-gray-200 cursor-not-allowed":"hover:bg-[#287db8]/10 text-[#0F172A]"}`}>{day}</button>;
            })}
          </div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-2">Time</p>
          {/* Free entry for any exact time (e.g. 6:15 AM), plus 30-min presets. */}
          <TimeSelects value={selTime} onChange={setSelTime} />
          <div className="grid grid-cols-4 gap-1 mb-4 max-h-40 overflow-y-auto">
            {TIME_OPTIONS.map((t)=>{
              const v=timeToVal(t);
              return <button key={t} type="button" onClick={()=>setSelTime(v)}
                className={`py-1.5 text-xs rounded transition-colors ${selTime===v?"bg-[#287db8] text-white font-semibold":"bg-gray-50 hover:bg-[#287db8]/10 text-[#0F172A]"}`}>{t}</button>;
            })}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={()=>onConfirm("","")} className="text-xs text-gray-400 hover:text-gray-600 px-3 py-2">Clear</button>
            <div className="flex-1"/>
            <button type="button" onClick={onClose} className="btn-outline px-4 py-2 text-sm">Cancel</button>
            <button type="button" onClick={()=>onConfirm(selDate,selTime)} disabled={!selDate} className="btn-primary px-4 py-2 text-sm">Set Date</button>
          </div>
        </div>
      </div>
    </div>
  );
}


export default function ListingDetailPage() {
  const { id }  = useParams();
  const router  = useRouter();
  const toast   = useToast();
  const { tempUnit, locale, currency } = useTenantSettings();
  const { permissions } = useDashboardPermissions();

  // View-only demo: there's no signed-in user, so every write action would throw.
  // demoGuard() intercepts them and shows a friendly "not available in the demo"
  // message instead of silently failing (which looks broken).
  const demo = isDemo();
  // Throttle the "view-only" toast so clicking several disabled actions in a row
  // doesn't stack a pile of identical popups — one reminder every few seconds is
  // plenty. The action is still blocked every time.
  const demoToastAt = useRef(0);
  const demoGuard = () => {
    if (demo) {
      const now = Date.now();
      if (now - demoToastAt.current > 6000) { toast(DEMO_VIEW_ONLY_MESSAGE); demoToastAt.current = now; }
      return true;
    }
    return false;
  };

  const [booking,    setBooking]   = useState(null);
  const [gallery,    setGallery]   = useState(null);
  const [catalog,    setCatalog]   = useState(null);
  // id → name for EVERY product (incl. inactive/draft) so ordered items never
  // render as a raw Firestore id. Deleted products fall back to a friendly label.
  const [productNames, setProductNames] = useState({});
  const [loading,    setLoading]   = useState(true);
  const [saving,     setSaving]    = useState(false);
  const [teamMembers,   setTeamMembers]   = useState([]);
  const [agents,        setAgents]        = useState([]); // customer list for additional-agent autofill
  const [showAssignPicker, setShowAssignPicker] = useState(false);
  const [showQcPicker, setShowQcPicker] = useState(false);
  const [qcMode, setQcMode] = useState("notify_all");
  const [tab,        setTab]       = useState("overview");
  const [wfExpanded, setWfExpanded] = useState(false); // mobile workflow timeline toggle
  const [showDeliver,  setShowDeliver]  = useState(false);
  const [delivering,   setDelivering]  = useState(false);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailNote,    setEmailNote]   = useState("");
  const [emailTo,      setEmailTo]     = useState(""); // delivery recipient(s), comma-separated
  const [toSuggestOpen, setToSuggestOpen] = useState(false); // "To" autocomplete dropdown
  const [toSuggestHl,   setToSuggestHl]   = useState(0);
  const toBlurTimer = useRef(null);
  const [markFulfilled, setMarkFulfilled] = useState(true); // "mark order fulfilled" on delivery — default on
  const [markingFulfilled, setMarkingFulfilled] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState("now"); // "now" | "later"
  const [scheduledAt,  setScheduledAt]  = useState("");     // local "YYYY-MM-DDTHH:MM"
  const [deliverDate,  setDeliverDate]  = useState("");
  const [deliverTime,  setDeliverTime]  = useState("");
  const [showDeliverDtPicker, setShowDeliverDtPicker] = useState(false);
  const [showReschedModal,    setShowReschedModal]    = useState(false);
  const [reschedDate,         setReschedDate]         = useState("");
  const [reschedTime,         setReschedTime]         = useState("");
  const [reschedApptIdx,      setReschedApptIdx]      = useState(null); // null = main booking, number = additional appt index
  const [showReschedDtPicker, setShowReschedDtPicker] = useState(false);
  const [waiveReschedFee,     setWaiveReschedFee]     = useState(false);
  const [notifyResched,       setNotifyResched]       = useState(true);
  const [schedApprovalDate,     setSchedApprovalDate]     = useState("");
  const [schedApprovalTime,     setSchedApprovalTime]     = useState("");
  const [schedApprovalSaving,   setSchedApprovalSaving]   = useState(false);
  const [schedApprovalMsg,      setSchedApprovalMsg]      = useState("");

  // Property website state
  const [propSite,      setPropSite]      = useState({});
  const [savingPropSite, setSavingPropSite] = useState(false);
  const [propSiteMsg,   setPropSiteMsg]   = useState({ text: "", type: "" });
  const [tenantSlug,    setTenantSlug]    = useState("");
  const [showWeather,   setShowWeather]   = useState(true);
  // Compact admin header "more actions" dropdown.
  const [headerMenu,    setHeaderMenu]    = useState(false);
  // Controlled open state for the additional-agents editor form (the read-only
  // list now lives inline in the Client & Project row, beside the primary client).
  const [agentsEditOpen, setAgentsEditOpen] = useState(false);
  // Shoot & Team "More" dropdown (holds Postpone / Cancel booking).
  const [shootMoreMenu,  setShootMoreMenu]  = useState(false);

  // Close the header overflow + shoot "More" dropdowns on Escape (outside-click
  // is already handled by each menu's own overlay). Layout-only, no data impact.
  useEffect(() => {
    if (!headerMenu && !shootMoreMenu) return;
    const onKey = (e) => {
      if (e.key === "Escape") { setHeaderMenu(false); setShootMoreMenu(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [headerMenu, shootMoreMenu]);

  // Marketing tab state
  const [analytics,        setAnalytics]        = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
const [listingUrl,       setListingUrl]        = useState("");

  // Agent access state
  const [sendingAgentAccess, setSendingAgentAccess] = useState(false);
  const [agentAccessMsg,     setAgentAccessMsg]     = useState("");

  // Invoice state
  const [sendingInvoice, setSendingInvoice] = useState(false);
  const [invoiceMsg,     setInvoiceMsg]     = useState("");

  // Payment reminder state
  const [sendingReminder, setSendingReminder] = useState(false);
  const [reminderMsg,     setReminderMsg]     = useState("");

  // Deposit request state
  const [sendingDeposit, setSendingDeposit] = useState(false);
  const [depositLinkMsg, setDepositLinkMsg] = useState("");
  const [depositUrl,     setDepositUrl]     = useState("");
  // Deposit recipient: "all" (every agent on the booking) or a specific agent email.
  const [depositRecipient, setDepositRecipient] = useState("all");

  // Payments tab v2 — single request flow (review-before-send). payKind is the
  // selected radio amount; reviewMode (when set) opens the review-only modal and
  // names which request is being reviewed. Nothing sends until the modal confirms.
  const [payKind,          setPayKind]          = useState(null); // "deposit" | "balance" | "full"
  const [reviewMode,       setReviewMode]       = useState(null); // null | "deposit" | "balance" | "full" | "invoice"
  const [recordOpenV2,     setRecordOpenV2]     = useState(false);

  // Manual payment recording
  const [manualMode,   setManualMode]   = useState(null); // "deposit" | "full" | null
  const [manualAmount, setManualAmount] = useState("");
  const [manualMethod, setManualMethod] = useState("card"); // card | check | cash | other
  const [manualMethodOther, setManualMethodOther] = useState("");
  const [manualNote, setManualNote] = useState("");
  const [editingCollected, setEditingCollected] = useState(false);
  const [collectedDraft, setCollectedDraft] = useState("");

  // Cancel / hide state
  const [cancelling,  setCancelling]  = useState(false);
  const [hiding,      setHiding]      = useState(false);

  // Role-based access
  const [userRole, setUserRole] = useState("owner"); // "owner" | "admin" | "manager"
  const [convertingToListing, setConvertingToListing] = useState(false);

  // Service agreement (unsigned) — send / resend / remind from the listing.
  const [agreementConfigured, setAgreementConfigured] = useState(false);
  const [agreementSending,    setAgreementSending]    = useState(false);
  const [agreementMsg,        setAgreementMsg]        = useState("");
  // The actual tenant agreement document text (reused from the already-fetched
  // tenant config) + its resolved preview state, for the preview-then-send modal.
  const [agreementText,       setAgreementText]       = useState("");
  const [agreementPreview,    setAgreementPreview]    = useState(false);
  const [agreementVersion,    setAgreementVersion]    = useState("");

  // Autofill (MLS / Redfin)
  const [autofillSource, setAutofillSource] = useState("");
  const [autofilling,    setAutofilling]    = useState(false);
  const [autofillMsg,    setAutofillMsg]    = useState("");

  async function convertToListing() {
    if (demoGuard()) return;
    setConvertingToListing(true);
    try {
      const token = await auth.currentUser?.getIdToken(true);
      const res = await fetch(`/api/dashboard/bookings/${id}/create-listing`, {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setBooking((b) => ({ ...b, isListing: true }));
        setConvertingToListing(false);
        return;
      }
      const d = await res.json().catch(() => ({}));
      alert(d.error || `Failed to create listing (${res.status})`);
    } catch (e) {
      alert(e.message || "Unexpected error");
    }
    setConvertingToListing(false);
  }

  // Activity log
  const [activityLog,     setActivityLog]     = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [actCat,          setActCat]          = useState("all");  // category filter
  const [actLimit,        setActLimit]        = useState(25);     // pagination window
  const [galLimit,        setGalLimit]        = useState(48);     // gallery photo pagination
  const [propSection,     setPropSection]     = useState("details"); // Property Site internal section

  // Revisions
  const [revisions,        setRevisions]        = useState(null); // null = not yet loaded
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [revFilter,        setRevFilter]        = useState("all");
  const [revExpanded,      setRevExpanded]      = useState(null);
  const [revNotes,         setRevNotes]         = useState({});
  const [lightbox,         setLightbox]         = useState(null); // { items, index }
  const [revSaving,        setRevSaving]        = useState(null);

  useEffect(() => {
    load();
  }, [id]);

  async function loadActivity() {
    if (demo) { setActivityLog([]); return; }
    setActivityLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      // Merged booking activity: everything sent from the platform (invoices,
      // reminders, links, deliveries, payments) + gallery view/download events.
      const res = await fetch(`/api/dashboard/bookings/${id}/activity`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) { const d = await res.json(); setActivityLog(d.activity || []); }
    } catch { /* ignore */ }
    setActivityLoading(false);
  }

  async function loadRevisions() {
    if (demo) { setRevisions([]); return; }
    setRevisionsLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res   = await fetch(`/api/dashboard/revisions?bookingId=${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data  = await res.json();
      setRevisions(data.revisions || []);
    } catch { setRevisions([]); }
    setRevisionsLoading(false);
  }

  async function updateRevisionStatus(revId, status) {
    setRevSaving(revId);
    const token = await auth.currentUser?.getIdToken();
    await fetch(`/api/dashboard/revisions/${revId}`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body:    JSON.stringify({ status, adminNotes: revNotes[revId] || "" }),
    });
    setRevSaving(null);
    loadRevisions();
  }

  async function load() {
    // Demo mode: populate the one openable example entirely from local sample
    // data — there is no signed-in user or backend to call.
    if (demo) {
      const d = getDemoListingDetail(id);
      if (d) {
        setBooking(d.booking);
        setGallery(d.gallery);
        setCatalog(d.catalog);
        setProductNames(d.productNames || {});
        setTeamMembers(d.team || []);
        setTenantSlug("aperture");
        setListingUrl(`${getAppUrl()}/aperture/property/${id}`);
        if (d.booking?.propertyWebsite) setPropSite(d.booking.propertyWebsite);
        setRevisions([]);
      }
      setLoading(false);
      return;
    }

    const token = await auth.currentUser?.getIdToken(true);
    if (!token) return;

    // Get user role from claims
    const result = await auth.currentUser.getIdTokenResult();
    setUserRole(result.claims?.role || "owner");

    const [bRes, gRes, tRes, mRes, aRes] = await Promise.all([
      fetch(`/api/dashboard/bookings/${id}`, { headers: { Authorization: `Bearer ${token}` } }),
      fetch(`/api/dashboard/listings/${id}/gallery`, { headers: { Authorization: `Bearer ${token}` } }),
      fetch("/api/dashboard/tenant", { headers: { Authorization: `Bearer ${token}` } }),
      fetch("/api/dashboard/team", { headers: { Authorization: `Bearer ${token}` } }),
      fetch("/api/dashboard/agents", { headers: { Authorization: `Bearer ${token}` } }),
    ]);
    if (tRes.ok) {
      const { tenant } = await tRes.json();
      if (tenant?.slug) {
        setTenantSlug(tenant.slug);
        setListingUrl(`${getAppUrl()}/${tenant.slug}/property/${id}`);
        const catRes = await fetch(`/api/tenant-public/${tenant.slug}/catalog`);
        if (catRes.ok) setCatalog(await catRes.json());
      }
      // Build a name index from the FULL product catalog (owner view returns
      // inactive/draft items too) so "Services Ordered" resolves every id.
      try {
        const h = { headers: { Authorization: `Bearer ${token}` } };
        const [pk, sv, ad] = await Promise.all([
          fetch("/api/dashboard/products?type=packages", h),
          fetch("/api/dashboard/products?type=services", h),
          fetch("/api/dashboard/products?type=addons", h),
        ]);
        const names = {};
        for (const res of [pk, sv, ad]) {
          if (!res.ok) continue;
          for (const it of (await res.json()).items || []) {
            if (it?.id && it?.name) names[it.id] = it.name;
          }
        }
        setProductNames(names);
      } catch { /* name index is best-effort */ }
      setShowWeather(tenant?.availability?.showWeather ?? true);
      setAgreementConfigured(!!tenant?.bookingConfig?.serviceAgreement?.text);
      setAgreementText(tenant?.bookingConfig?.serviceAgreement?.text || "");
      setQcMode(tenant?.bookingConfig?.qcMode === "assign" ? "assign" : "notify_all");
    }

    if (bRes.ok) {
      const { booking: b } = await bRes.json();
      // Self-heal legacy bookings created before the appointment-numbering fix:
      // the first appointment landed in additionalAppointments while the primary
      // shoot date stayed empty, so the overview showed "Appt 1: Not set" with
      // the real appointments as Appt 2 / Appt 3. Promote the first additional
      // appointment into the primary slot (→ Appt 1) and persist it silently
      // (no "rescheduled" email/log — nothing is actually moving). Skipped for
      // deliberately postponed/cancelled bookings (an empty date there is
      // intentional).
      if (b && !b.shootDate && Array.isArray(b.additionalAppointments)
          && b.additionalAppointments.length > 0 && b.additionalAppointments[0]?.date
          && b.workflowStatus !== "postponed" && b.status !== "cancelled") {
        const [first, ...rest] = b.additionalAppointments;
        b.shootDate = first.date;
        b.shootTime = first.time || "";
        b.additionalAppointments = rest;
        try {
          const healToken = await auth.currentUser?.getIdToken();
          if (healToken) {
            fetch(`/api/dashboard/bookings/${id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${healToken}` },
              body: JSON.stringify({
                shootDate: b.shootDate,
                shootTime: b.shootTime,
                additionalAppointments: b.additionalAppointments,
                normalizeAppointments: true,
              }),
            }).catch(() => {});
          }
        } catch {}
      }
      setBooking(b);
      setEmailSubject(`Your listing media is ready | ${b.fullAddress || b.address || ""}`);
      // Pre-fill "To" with EVERY agent on the listing (primary client + co-listing
      // agents), deduped — not just the primary client email.
      {
        const seenE = new Set();
        const agentEmails = [];
        const pushE = (e) => { const v = String(e || "").toLowerCase().trim(); if (v && !seenE.has(v)) { seenE.add(v); agentEmails.push(v); } };
        pushE(b.clientEmail);
        for (const a of (b.additionalClients || [])) pushE(a?.email);
        setEmailTo(agentEmails.join(", "));
      }
      // Auto-fill the listing agent from the customer who booked (in real estate
      // media the client IS the listing agent). Only fills blanks so manual
      // edits are preserved.
      const agentDefaults = {
        agentName:      b.clientName  || "",
        agentEmail:     b.clientEmail || "",
        agentPhone:     b.clientPhone || "",
        agentBrokerage: b.clientCompany || b.clientBrokerage || b.brokerage || "",
      };
      if (b.propertyWebsite) {
        const pw = b.propertyWebsite;
        setPropSite({
          ...pw,
          agentName:      pw.agentName      || agentDefaults.agentName,
          agentEmail:     pw.agentEmail     || agentDefaults.agentEmail,
          agentPhone:     pw.agentPhone     || agentDefaults.agentPhone,
          agentBrokerage: pw.agentBrokerage || agentDefaults.agentBrokerage,
        });
      } else {
        setPropSite({ address: b.fullAddress || b.address || "", ...agentDefaults });
      }
    }
    if (gRes.ok) {
      const { gallery: g } = await gRes.json();
      setGallery(g);
    }
    if (mRes.ok) {
      const { members } = await mRes.json();
      setTeamMembers(members || []);
    }
    if (aRes?.ok) {
      try {
        const { agents: ag } = await aRes.json();
        setAgents(ag || []);
      } catch { /* customer list is best-effort */ }
    }
    setLoading(false);
  }

  // Save a typed-in additional agent to the tenant's customer list so it becomes
  // available for autofill everywhere. Returns true on success (or if it already
  // exists), appending to local `agents` state so suggestions update immediately.
  async function saveCustomer({ name, email, phone }) {
    if (demo) return false;
    const e = (email || "").trim();
    if (!e) return false;
    if (agents.some((a) => (a.email || "").toLowerCase() === e.toLowerCase())) return true;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return false;
      const res = await fetch("/api/dashboard/agents", {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ name: (name || "").trim(), email: e, phone: (phone || "").trim() }),
      });
      if (res.status === 409) return true; // already a customer
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      setAgents((prev) => [...prev, { id: data.agentId, name: (name || "").trim(), email: e, phone: (phone || "").trim() }]);
      return true;
    } catch {
      return false;
    }
  }

  // Re-fetch the booking when returning to this tab, so a date/appointment set
  // elsewhere (e.g. the booking edit form) shows up without a manual refresh.
  async function refreshBooking() {
    if (demo) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const r = await fetch(`/api/dashboard/bookings/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) { const { booking: b } = await r.json(); if (b) setBooking(b); }
    } catch { /* ignore */ }
  }
  useEffect(() => {
    const onFocus = () => refreshBooking();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshBooking(); });
    return () => { window.removeEventListener("focus", onFocus); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function patchBooking(fields) {
    if (demoGuard()) return;
    setSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(fields),
      });
      if (res.ok) {
        setBooking((b) => ({ ...b, ...fields }));
        toast("Saved.");
      } else {
        const d = await res.json().catch(() => ({}));
        toast(d.error || "Failed to save.", "error");
      }
    } catch { toast("Something went wrong.", "error"); }
    finally { setSaving(false); }
  }

  const [syncingGcal, setSyncingGcal] = useState(false);
  // Re-push this booking (main + all additional appointments) to the assigned
  // photographer's Google Calendar. Fixes bookings whose extra appointments
  // never landed on the calendar.
  async function syncToCalendar() {
    if (demoGuard()) return;
    setSyncingGcal(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/bookings/${id}/push-gcal`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` },
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) toast("Synced all appointments to Google Calendar.");
      else toast(d.error || "Could not sync to Google Calendar.", "error");
    } catch { toast("Could not sync to Google Calendar.", "error"); }
    finally { setSyncingGcal(false); }
  }

  async function postponeBooking() {
    if (demoGuard()) return;
    if (!confirm("Postpone this shoot? The date/time will be cleared and it's marked as awaiting a new date. The calendar event is removed and the client & photographer are notified.")) return;
    await patchBooking({ workflowStatus: "postponed", shootDate: "", shootTime: "" });
    setBooking((b) => ({ ...b, workflowStatus: "postponed", shootDate: "", shootTime: "" }));
  }

  async function cancelBooking() {
    if (demoGuard()) return;
    if (!confirm("Cancel this booking? This marks it cancelled, removes the calendar event, and notifies the client & photographer. This does not automatically refund any payment.")) return;
    await patchBooking({ status: "cancelled" });
    setBooking((b) => ({ ...b, status: "cancelled" }));
  }

  async function sendAgentAccess(sendEmail = true) {
    if (demoGuard()) return;
    setSendingAgentAccess(true);
    setAgentAccessMsg("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res   = await fetch(`/api/dashboard/listings/${id}/send-agent-access`, {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ sendEmail }),
      });
      const data = await res.json();
      if (res.ok) {
        setAgentAccessMsg(`Invite sent to ${booking?.clientEmail}`);
      } else {
        setAgentAccessMsg(data.error || "Failed to send agent access");
      }
    } catch {
      setAgentAccessMsg("Something went wrong");
    } finally {
      setSendingAgentAccess(false);
    }
  }

  // Send / resend the agreement for signing, or send a reminder. The server mints
  // the signing link, emails the client, and logs it to Activity.
  async function sendAgreement(action) {
    if (demoGuard()) return;
    setAgreementSending(true);
    setAgreementMsg("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/bookings/${id}/agreement`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (res.ok) {
        const nowIso = new Date().toISOString();
        setBooking((b) => ({
          ...b,
          agreementSentAt:     action === "remind" ? b?.agreementSentAt : nowIso,
          agreementRemindedAt: action === "remind" ? nowIso : b?.agreementRemindedAt,
        }));
        setAgreementMsg(action === "remind" ? "Reminder sent." : "Agreement sent for signing.");
        loadActivity();
      } else {
        setAgreementMsg(data.error || "Failed to send.");
      }
    } catch {
      setAgreementMsg("Failed to send.");
    } finally {
      setAgreementSending(false);
    }
  }

  // Open the agreement preview modal, resolving the document version the same
  // way the signing route does: sha1(text).slice(0,12). Blocks when there is no
  // template. The preview renders the ACTUAL tenant document; sending happens
  // only from inside the modal, against this exact reviewed snapshot.
  async function openAgreementPreview() {
    if (demoGuard()) return;
    const text = booking?.contractText || agreementText || "";
    if (!text) { setAgreementMsg("No agreement template configured for this account."); return; }
    try {
      const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
      const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      setAgreementVersion(hex.slice(0, 12));
    } catch { setAgreementVersion(booking?.contractAgreementVersion || ""); }
    setAgreementMsg("");
    setAgreementPreview(true);
  }

  function downloadAgreement() {
    if (!booking?.contractSigned) return;
    const esc = (s) => String(s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const fmt = (d) => d ? new Date(d).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" }) : "—";
    const biz = booking.contractCounterSignedBy || "Business";
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Service Agreement — ${esc(booking.fullAddress || booking.address || "")}</title>
      <style>
        @media print { @page { margin: 24mm; } .noprint { display:none; } }
        body { font-family: Georgia, 'Times New Roman', serif; color:#1a1a1a; max-width:740px; margin:32px auto; padding:0 24px; line-height:1.6; }
        h1 { font-size:22px; margin:0 0 4px; }
        .muted { color:#666; font-size:13px; }
        .agreement { white-space:pre-wrap; font-size:14px; margin:24px 0; padding:20px; background:#fafafa; border:1px solid #e5e5e5; border-radius:6px; }
        .sig { display:grid; grid-template-columns:1fr 1fr; gap:24px; margin-top:32px; border-top:1px solid #ddd; padding-top:24px; }
        .sig h3 { font-size:11px; text-transform:uppercase; letter-spacing:0.08em; color:#888; margin:0 0 8px; }
        .sig .name { font-size:18px; font-family:'Brush Script MT', cursive; }
        .meta { font-size:12px; color:#666; margin-top:6px; }
        .btn { background:#0F172A; color:#fff; border:none; padding:10px 20px; border-radius:6px; font-family:sans-serif; font-size:14px; cursor:pointer; }
      </style></head><body>
      <button class="noprint btn" onclick="window.print()">Save as PDF</button>
      <div style="margin-top:24px">
        <h1>Service Agreement</h1>
        <p class="muted">${esc(booking.fullAddress || booking.address || "")}</p>
        <p class="muted">Booking #${esc((booking.id || "").slice(-6).toUpperCase())}</p>
      </div>
      <div class="agreement">${esc(booking.contractText || "No agreement text was stored for this booking.")}</div>
      <div class="sig">
        <div>
          <h3>Client Acceptance</h3>
          <div class="name">${esc(booking.contractSignerName || booking.clientName || "")}</div>
          <div class="meta">${booking.contractAcceptanceMethod === "checkbox" ? "Agreed to Service Agreement" : "Signed"}: ${fmt(booking.contractSignedAt)}</div>
          ${booking.clientEmail ? `<div class="meta">Email: ${esc(booking.clientEmail)}</div>` : ""}
          ${booking.contractAgreementVersion ? `<div class="meta">Agreement version: ${esc(booking.contractAgreementVersion)}</div>` : ""}
          ${booking.contractSignerIp ? `<div class="meta">IP: ${esc(booking.contractSignerIp)}</div>` : ""}
          ${booking.contractUserAgent ? `<div class="meta">Device: ${esc(booking.contractUserAgent)}</div>` : ""}
        </div>
        <div>
          <h3>Business</h3>
          <div class="name">${esc(biz)}</div>
          <div class="meta">Counter-signed: ${fmt(booking.contractCounterSignedAt)}</div>
        </div>
      </div>
      </body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  }

  async function openGalleryEditor() {
    if (demoGuard()) return;
    if (gallery) {
      router.push(`/dashboard/galleries/${gallery.id}`);
      return;
    }
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/dashboard/bookings/${id}/gallery`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (res.ok) {
      router.push(`/dashboard/galleries/${data.galleryId}`);
    }
  }

  async function deliverGallery() {
    if (demoGuard()) return;
    if (!gallery) { toast("No gallery to deliver yet — upload media first.", "error"); return; }
    if (deliveryMode === "later" && !scheduledAt) { toast("Pick a date and time.", "error"); return; }
    if (deliveryMode === "later" && new Date(scheduledAt) <= new Date()) {
      toast("Scheduled time must be in the future.", "error"); return;
    }
    // Parse the recipient field (comma/semicolon/space separated). Require at
    // least one — otherwise a blank client email would silently deliver nothing.
    const recipients = (emailTo || "")
      .split(/[,;\s]+/)
      .map((e) => e.trim())
      .filter(Boolean);
    if (recipients.length === 0) {
      toast("Add a recipient email address.", "error"); return;
    }
    setDelivering(true);
    const token = await auth.currentUser.getIdToken();
    // Only mark fulfilled on an immediate send (a scheduled delivery hasn't
    // actually gone out yet, so it can't be "fulfilled" now).
    const willMarkFulfilled = deliveryMode === "now" && markFulfilled;
    const body  = {
      subject: emailSubject,
      note:    emailNote,
      to:      recipients,
      ...(willMarkFulfilled ? { markFulfilled: true } : {}),
      ...(deliveryMode === "later" ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
    };
    const res = await fetch(`/api/dashboard/galleries/${gallery.id}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    setDelivering(false);
    if (res.ok) {
      setShowDeliver(false);
      const mergedAuth = [...new Set([...(gallery.authorizedEmails || []), ...recipients])];
      if (deliveryMode === "later") {
        toast(`Delivery scheduled for ${new Date(scheduledAt).toLocaleString()}.`);
        setGallery((g) => ({ ...g, authorizedEmails: mergedAuth, scheduledDelivery: { scheduledAt: new Date(scheduledAt), status: "pending" } }));
      } else {
        setGallery((g) => ({ ...g, delivered: true, authorizedEmails: mergedAuth, scheduledDelivery: null }));
        // Mirror the server's workflow advance so the badge updates immediately.
        setBooking((b) => ({ ...b, workflowStatus: willMarkFulfilled ? "fulfilled" : "delivered" }));
        toast(willMarkFulfilled ? "Gallery delivered — order marked fulfilled." : "Gallery delivered to client.");
      }
    } else {
      const d = await res.json().catch(() => ({}));
      toast(d.error || "Failed to deliver.", "error");
    }
  }

  // Manually mark the order fulfilled (or reopen it). Fulfilled is a deliberate
  // studio decision that outranks the auto-computed "delivered/completed" status —
  // for the case where paid + delivered still isn't truly done.
  async function setFulfilled(fulfill) {
    if (demoGuard()) return;
    setMarkingFulfilled(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const nextStatus = fulfill
        ? "fulfilled"
        : resolveWorkflowStatus({ ...booking, workflowStatus: null }, { gallery, revisions: revisions ?? undefined });
      const res = await fetch(`/api/dashboard/bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ workflowStatus: nextStatus }),
      });
      if (res.ok) {
        setBooking((b) => ({ ...b, workflowStatus: nextStatus }));
        toast(fulfill ? "Order marked fulfilled." : "Order reopened.");
      } else {
        const d = await res.json().catch(() => ({}));
        toast(d.error || "Failed to update status.", "error");
      }
    } catch { toast("Something went wrong.", "error"); }
    finally { setMarkingFulfilled(false); }
  }

  async function cancelScheduledDelivery() {
    if (demoGuard()) return;
    if (!gallery) return;
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/dashboard/galleries/${gallery.id}/send`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      toast("Scheduled delivery cancelled.");
      setGallery((g) => ({ ...g, scheduledDelivery: null }));
    } else {
      toast("Failed to cancel.", "error");
    }
  }

  async function retryScheduledDelivery() {
    if (demoGuard()) return;
    if (!gallery) return;
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/dashboard/galleries/${gallery.id}/send`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      toast("Delivery queued for retry — will send within 15 minutes.");
      setGallery((g) => ({
        ...g,
        scheduledDelivery: { ...g.scheduledDelivery, status: "pending", scheduledAt: new Date(data.retryAt) },
      }));
    } else {
      toast("Failed to retry.", "error");
    }
  }

  async function toggleUnlock() {
    if (demoGuard()) return;
    if (!gallery) return;
    const token = await auth.currentUser.getIdToken();
    const newVal = !gallery.unlocked;
    await fetch(`/api/dashboard/galleries/${gallery.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ unlocked: newVal }),
    });
    setGallery((g) => ({ ...g, unlocked: newVal }));
  }

  async function savePropSite() {
    if (demoGuard()) return;
    setSavingPropSite(true);
    setPropSiteMsg({ text: "", type: "" });
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ propertyWebsite: { ...propSite, features: (propSite.features || []).filter((f) => f.trim()) } }),
      });
      if (res.ok) {
        setBooking((b) => ({ ...b, propertyWebsite: propSite }));
        setPropSiteMsg({ text: "Property website saved.", type: "success" });
      } else {
        const d = await res.json().catch(() => ({}));
        setPropSiteMsg({ text: d.error || "Failed to save.", type: "error" });
      }
    } catch { setPropSiteMsg({ text: "Something went wrong.", type: "error" }); }
    finally { setSavingPropSite(false); }
  }

  function setPropField(field, value) {
    setPropSite((p) => ({ ...p, [field]: value }));
  }

  // Saves the brochure photo selection specifically (uses the same
  // propertyWebsite PATCH) with a brochure-specific status message so it's clear
  // what was saved.
  const [savingBrochure, setSavingBrochure] = useState(false);
  const [brochureMsg,    setBrochureMsg]    = useState({ text: "", type: "" });
  const [brochurePickerOpen, setBrochurePickerOpen] = useState(false);
  const [brochureDraft,      setBrochureDraft]      = useState([]); // buffered order inside the modal
  const [brochurePage,       setBrochurePage]       = useState(0);  // modal grid pagination
  async function saveBrochurePhotos(overrideKeys) {
    if (demoGuard()) return false;
    setSavingBrochure(true);
    setBrochureMsg({ text: "", type: "" });
    // The modal picker passes its freshly-chosen order so persistence never
    // races the propSite state update; the card's own button calls with no arg
    // and persists whatever is already in propSite.
    const nextSite = {
      ...propSite,
      features: (propSite.features || []).filter((f) => f.trim()),
      ...(Array.isArray(overrideKeys) ? { brochureImageKeys: overrideKeys } : {}),
    };
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ propertyWebsite: nextSite }),
      });
      if (res.ok) {
        if (Array.isArray(overrideKeys)) setPropField("brochureImageKeys", overrideKeys);
        setBooking((b) => ({ ...b, propertyWebsite: nextSite }));
        setBrochureMsg({ text: "Brochure photos saved.", type: "success" });
        return true;
      } else {
        const d = await res.json().catch(() => ({}));
        setBrochureMsg({ text: d.error || "Failed to save.", type: "error" });
        return false;
      }
    } catch { setBrochureMsg({ text: "Something went wrong.", type: "error" }); return false; }
    finally { setSavingBrochure(false); }
  }

  async function handleAutofill() {
    if (demoGuard()) return;
    if (!autofillSource.trim()) return;
    setAutofilling(true);
    setAutofillMsg("");
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/dashboard/listings/${id}/autofill`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ source: autofillSource.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.fields && Object.keys(data.fields).length > 0) {
        Object.entries(data.fields).forEach(([k, v]) => setPropField(k, v));
        setAutofillMsg("Fields filled in — review and save.");
      } else {
        setAutofillMsg(data.message || "No data found for that source.");
      }
    } catch {
      setAutofillMsg("Auto-fill failed. Enter details manually.");
    } finally {
      setAutofilling(false);
    }
  }

  async function loadAnalytics() {
    if (demo) { setAnalyticsLoading(false); return; }
    setAnalyticsLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/listings/${id}/analytics`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setAnalytics(await res.json());
    } catch {}
    finally { setAnalyticsLoading(false); }
  }

if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-5 h-5 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
    </div>
  );
  if (!booking) return (
    <div className="p-8 text-gray-500">
      Listing not found.
      <Link href="/dashboard/listings" className="block mt-2 text-[#287db8] text-sm hover:underline">← Back to listings</Link>
    </div>
  );

  if (booking.isListing === false) return (
    <div className="min-h-screen flex items-center justify-center p-8" style={{ background: "var(--bg-base)" }}>
      <div className="bg-white border border-gray-200 rounded-2xl p-8 max-w-md w-full text-center shadow-sm">
        <div className="w-14 h-14 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto mb-4">
          <svg width="24" height="24" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-amber-500">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
          </svg>
        </div>
        <h2 className="text-lg font-semibold text-[#0F172A] mb-1">{booking.fullAddress || booking.address || "This booking"}</h2>
        <p className="text-sm text-gray-500 mb-6">This booking hasn't been activated as a listing yet. Creating a listing enables the agent portal, gallery delivery, and client-facing features.</p>
        <button
          onClick={convertToListing}
          disabled={convertingToListing}
          className="w-full py-2.5 px-6 rounded-xl bg-[#287db8] text-white font-semibold text-sm hover:bg-[#2a72b8] transition-colors disabled:opacity-60">
          {convertingToListing ? "Creating listing…" : "Create Listing"}
        </button>
        <Link href="/dashboard/bookings" className="block mt-3 text-xs text-gray-400 hover:text-gray-600">← Back to bookings</Link>
      </div>
    </div>
  );

  const coverUrl = galleryCoverUrl(gallery);
  const images   = (gallery?.media || []).filter((m) => !m.fileType?.startsWith("video/"));
  const videos   = (gallery?.media || []).filter((m) =>  m.fileType?.startsWith("video/"));
  const address  = booking.fullAddress || booking.address || "Property";
  // A date-only string ("2026-07-16") parses as UTC midnight and would display
  // as the PREVIOUS day in negative-offset timezones — after a reschedule that
  // made it read like the old date. Anchor date-only values to local noon.
  const shootDateRaw = booking.shootDate || booking.preferredDate;
  const shootDateDisplay = shootDateRaw
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(shootDateRaw) ? `${shootDateRaw}T12:00:00` : shootDateRaw)
        .toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })
    : null;
  // Prices/revenue are gated by the "View Revenue & Pricing" permission
  // (canViewRevenue), which the owner grants per member and which defaults OFF
  // for managers/custom roles. Owners & admins always see it.
  const canViewRevenue = userRole === "owner" || userRole === "admin" || !!permissions?.canViewRevenue;
  // Strip dollar amounts (e.g. a reschedule late-fee note) from activity text
  // for members who can't view pricing.
  const scrubMoney = (text) => canViewRevenue ? text
    : String(text || "").replace(/\s*\(\+?\$[\d,.]+[^)]*\)/g, "").replace(/\$[\d,.]+/g, "an amount");

  // Accurate money tracking: how much has actually been collected, and the real
  // remaining balance. bookingTotal is the pre-discount subtotal; netTotal is
  // what the client actually owes after any promo — balances derive from netTotal
  // so a discounted booking doesn't show the full amount as still owed.
  const bookingTotal   = Number(booking.totalPrice) || 0;
  const promoDiscount  = Number(booking.promoDiscount) || 0;
  const netTotal       = Math.max(0, bookingTotal - promoDiscount);
  // Authoritative "actually collected" from the payment activity ledger (what
  // Stripe truly captured) — NOT the stored depositAmount/remainingBalance,
  // which are EXPECTED figures that over-state what was paid when a stale
  // payment link captured less than the booking later owed. Loaded lazily with
  // the Payments/Activity tabs; until then we fall back to the stored figures.
  const _ledger = collectedCentsFromActivity(activityLog);
  const ledgerCollected = _ledger.hasLedger ? _ledger.collectedCents / 100 : null;
  const offlineCollected = Number(booking.offlinePaymentAmount) || 0;
  const amountCollected = Math.max(
    offlineCollected,
    ledgerCollected != null ? ledgerCollected
      : ((booking.paidInFull || booking.balancePaid) ? netTotal
          : booking.depositPaid ? (Number(booking.depositAmount) || 0) : 0)
  );
  const accurateBalance = Math.max(0, netTotal - amountCollected);

  // Record an exact collected amount (single source of truth for the balance).
  async function setCollectedAmount(amt) {
    const a = Math.max(0, Number(amt) || 0);
    await patchBooking({
      offlinePaymentAmount: a,
      remainingBalance:     Math.max(0, netTotal - a),
      depositPaid:          a > 0,
      depositAmount:        a > 0 && a < netTotal ? a : (Number(booking.depositAmount) || 0),
      balancePaid:          a >= netTotal && netTotal > 0,
      paidInFull:           a >= netTotal && netTotal > 0,
    });
  }

  // The client is charged from the STORED remainingBalance. If it drifted from
  // the real balance (total − collected) — e.g. a service was added after a
  // deposit on an older version — the client would owe the wrong amount. Detect
  // that and let the tenant resync it with one click.
  const storedBalance   = Number(booking.remainingBalance) || 0;
  const balanceMismatch = !booking.paidInFull && !booking.balancePaid &&
    Math.abs(storedBalance - accurateBalance) > 0.01;
  async function recalcBalance() {
    await patchBooking({
      remainingBalance: accurateBalance,
      ...(accurateBalance > 0 ? { balancePaid: false, paidInFull: false } : {}),
    });
  }

  const balanceDue = !booking.paidInFull && !booking.balancePaid;

  // Stepper state computation
  const wfStatus   = resolveWorkflowStatus(booking, { gallery, revisions: revisions ?? undefined });
  const isShootPast = booking.shootDate && new Date((booking.shootDate.split("T")[0]) + "T23:59:00") < new Date();
  const hasPhotog   = !!(booking.photographerId || booking.photographerName);
  const hasMedia    = (gallery?.media?.length || 0) > 0;
  const isDelivered = !!gallery?.delivered;

  // Friendly display names for assigned team members. Assignments made via
  // "Assign me" store displayName||email, so some records surface a raw email or
  // username. Prefer the member's name from already-loaded teamMembers; fall
  // back to a non-email stored name, then the member email, then whatever was
  // stored. No extra Firestore reads — teamMembers is already in state.
  const _member = (mid) => (mid ? teamMembers.find((m) => m.id === mid) : null);
  const resolveMemberName = (mid, stored) => {
    const m = _member(mid);
    if (m?.name) return m.name;
    if (stored && !/@/.test(stored)) return stored;
    return m?.email || stored || null;
  };
  const photographerDisplay = resolveMemberName(booking.photographerId, booking.photographerName);
  const qcDisplay           = resolveMemberName(booking.qcId, booking.qcName);

  const STEPS = [
    { label: "Booked",     sub: null },
    { label: "Confirmed",  sub: booking.shootDate ? new Date((booking.shootDate.split("T")[0]) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null },
    { label: "Assigned",   sub: photographerDisplay || null },
    { label: "Shot",       sub: isShootPast ? "Complete" : null },
    { label: "Editing",    sub: null },
    { label: "QA",         sub: null },
    { label: "Delivered",  sub: null },
  ];

  function stepState(i) {
    if (isDelivered)  return i < 7 ? "done" : "done";
    if (i === 0)      return "done";
    if (i === 1)      return (booking.shootDate || booking.scheduleApprovalStatus === "confirmed") ? "done" : "none";
    if (i === 2)      return hasPhotog ? "done" : "none";
    if (i === 3)      return isShootPast ? "done" : "none";
    if (i === 4)      return (isShootPast && hasMedia) ? "active" : (isShootPast ? "none" : "none");
    if (i === 5)      return wfStatus === "revisions" ? "active" : "none";
    if (i === 6)      return "none";
    return "none";
  }

  // Determine first non-done step as active if no explicit active step
  const firstActive = STEPS.findIndex((_, i) => stepState(i) === "active");
  const firstNone   = STEPS.findIndex((_, i) => stepState(i) === "none");
  const activeIdx   = firstActive >= 0 ? firstActive : (isDelivered ? 6 : firstNone >= 0 ? firstNone : 0);

  const nextHint = isDelivered ? (wfStatus === "completed" ? "Listing complete and paid" : "Listing delivered") :
    wfStatus === "revisions" ? "Address revision requests then re-deliver" :
    !booking.shootDate ? "Confirm the shoot date and time" :
    !hasPhotog ? "Assign a photographer" :
    !isShootPast ? `Complete the shoot on ${STEPS[1].sub || "scheduled date"}` :
    !hasMedia ? "Upload media to the gallery" :
    "Review and deliver the gallery";

  // A property website is a delivery REQUIREMENT only when it was actually
  // ORDERED for this listing — never merely because someone opened the Property
  // Site tab and typed a draft. Two independent signals, both from data already
  // loaded (no extra reads):
  //   1. The ordered products/line-items name a website/property site in their
  //      product name, deliverables, description or feature list, AND
  //   2. The studio has not excluded the site from this delivery
  //      (gallery.showPropertyWebsiteLink !== false; undefined = included).
  // This correctly keeps an ordered-but-unstarted site as an outstanding
  // requirement, and correctly ignores an unordered started draft. It never
  // weakens an existing hard gate — this checklist is advisory only.
  const _siteRe = /\b(web ?site|property site|property website|single[- ]property|listing site|microsite)\b/i;
  const _orderedCatalogItems = (() => {
    if (!catalog) return [];
    const all = [...(catalog.packages || []), ...(catalog.services || []), ...(catalog.addons || [])];
    const ids = new Set([
      ...(booking.packageIds?.length > 0 ? booking.packageIds : (booking.packageId ? [booking.packageId] : [])),
      ...(booking.serviceIds || []),
      ...(booking.addonIds || []),
    ]);
    return all.filter((x) => ids.has(x.id));
  })();
  const _orderMentionsSite =
    _orderedCatalogItems.some((it) => _siteRe.test(
      [it?.name, it?.description, it?.deliverables, ...(Array.isArray(it?.features) ? it.features : [])]
        .filter(Boolean).join(" ")
    )) ||
    (booking.customLineItems || []).some((li) => _siteRe.test(String(li?.name || li?.label || li?.description || "")));
  const websiteOrdered = _orderMentionsSite && gallery?.showPropertyWebsiteLink !== false;
  const propSiteSaved = !!(propSite.address && propSite.beds);
  // Deliver readiness checklist — payment is advisory (tenant-specific payment
  // policies decide whether a balance actually blocks delivery; this does not
  // introduce a universal payment-before-delivery gate).
  const readinessItems = [
    { label: "Media uploaded",  done: hasMedia },
    { label: "Payment on file", done: !!(booking.depositPaid || booking.paidInFull) },
    ...(websiteOrdered ? [{ label: "Property site saved", done: propSiteSaved }] : []),
  ];
  const readinessPct = Math.round((readinessItems.filter((x) => x.done).length / readinessItems.length) * 100);
  // When production is still outstanding (not delivered + requirements unmet),
  // the overview surfaces delivery readiness at the top and leads with the
  // Shoot & Team section ahead of Client & Project (#9 ordering).
  const productionOutstanding = !isDelivered && readinessPct < 100;

  // Section tabs — hoisted so both the desktop strip and the mobile <select>
  // render from one source and share the same lazy-load side effects.
  const listingTabs = [
    { id: "overview",  label: "Overview" },
    { id: "orders",    label: "Payments" },
    { id: "gallery",   label: "Gallery" },
    { id: "property",  label: "Property Site" },
    { id: "marketing", label: "Marketing" },
    { id: "revisions", label: "Revisions", badge: revisions ? revisions.filter((r) => r.status === "pending").length : 0 },
    { id: "activity",  label: "Activity" },
  ];
  function selectTab(t) {
    setTab(t);
    if (t === "marketing" && !analytics) loadAnalytics();
    if ((t === "activity" || t === "orders") && activityLog.length === 0) loadActivity();
    if (t === "revisions" && revisions === null) loadRevisions();
  }
  // Progress for the collapsed mobile workflow summary.
  const wfDoneCount = isDelivered ? STEPS.length : activeIdx;
  const wfPct = Math.round((wfDoneCount / STEPS.length) * 100);

  return (
    <div className="lst-ws min-h-screen" style={{ background: OV.pageBg }}>
      {/* ──────────────────────────────────────────────────────────────
          Listing-workspace readability & hierarchy refinement.
          ONE scoped stylesheet, every selector prefixed `.lst-ws`, so it
          raises contrast / typography / card separation across all seven
          tabs without touching any other page. The listing page is
          effectively light-only (hardcoded hex + OV tokens), so these
          light overrides cannot regress the global `.dark` theme.
          Addresses refinement spec items 1,2,3,5,6,10.
      ────────────────────────────────────────────────────────────── */}
      <style dangerouslySetInnerHTML={{ __html: `
        /* (2) MAJOR: darken excessively-light utility greys so real
           information never reads as disabled. Decorative dividers/dots
           (gray-200/300) and opacity-based disabled states are left alone. */
        .lst-ws .text-gray-400, .lst-ws .text-slate-400 { color:#475467; }
        .lst-ws .text-gray-500, .lst-ws .text-slate-500 { color:#344054; }
        .lst-ws .text-gray-600, .lst-ws .text-slate-600 { color:#344054; }
        /* icon-only buttons that use gray-400 for the glyph stay muted but legible */
        .lst-ws button:disabled .text-gray-400,
        .lst-ws button:disabled .text-slate-400 { color:#9CA3AF; }

        /* (1) field labels: sentence case, readable size/weight/colour.
           Scoped so the global .label-field (used app-wide) is untouched. */
        .lst-ws .label-field {
          font-size:13px; font-weight:600; letter-spacing:0;
          text-transform:none; color:#344054;
        }

        /* (3) card / section separation: visible boundary, soft lift,
           consistent radius. Keeps white cards. */
        .lst-ws .card {
          border-color:#DCE2EA;
          border-radius:15px;
          box-shadow:0 2px 5px rgba(16,24,40,0.035);
        }

        /* (6)/(8) primary actions read as a solid KyoriaOS-blue button.
           Scoped override of the global outline-style .btn-primary. */
        .lst-ws .btn-primary {
          background:#176FAA; border:1px solid #176FAA; color:#FFFFFF;
          font-size:14px; font-weight:600; min-height:40px;
        }
        .lst-ws .btn-primary:hover { background:#13608F; border-color:#13608F; color:#FFFFFF; }
        .lst-ws .btn-primary:disabled { background:#A9C2D4; border-color:#A9C2D4; color:#FFFFFF; opacity:1; }

        /* (1) financial figures: tabular alignment where marked. */
        .lst-ws .tabular-nums, .lst-ws .money-fig { font-variant-numeric: tabular-nums; }

        /* (5) primary nav tabs handled inline on the buttons (see tab strip). */
      ` }} />
      {/* Breadcrumb / Back to Listings */}
      <div className="flex items-center gap-2 px-4 sm:px-7 pt-4 pb-0" style={{ fontSize: 13, color: "#9CA3AF" }}>
        <Link href="/dashboard/listings" className="inline-flex items-center gap-1 hover:text-[#287db8] transition-colors font-medium">
          <span className="lg:hidden">←</span> <span>Listings</span>
        </Link>
        <span className="hidden lg:inline" style={{ color: "#D1D5DB" }}>/</span>
        <span className="hidden lg:inline text-[#0F172A] font-medium truncate max-w-xs">{address}</span>
      </div>

      {/* Demo notice — sets expectations that this is a sample, view-only listing */}
      {demo && (
        <div className="mx-7 mt-3 rounded-xl px-4 py-3 flex items-start gap-2.5"
          style={{ background: "#EAF3FB", border: "1px solid #C9E0F3" }}>
          <span aria-hidden style={{ fontSize: 15, lineHeight: "20px" }}>👁️</span>
          <p className="text-[13px] leading-snug" style={{ color: "#215681" }}>
            <strong>Demo listing.</strong> This is a fully populated example so you can explore
            what a live listing looks like. It's view-only — buttons and actions are disabled here,
            but this is exactly where you'd manage delivery, payments, and the property website in
            your real KyoriaOS workspace.
          </p>
        </div>
      )}

      {/* ── Compact administrative header (replaces the cinematic cover hero) ──
          One sans-serif header that works at every breakpoint: identity on the
          left, primary actions on the right. ~80–100px tall on desktop. */}
      {(() => {
        // Location sub-line in the prototype's form: "San Diego, CA 92037"
        // (comma before state only, space before ZIP — never a comma before it).
        const _cityState = [booking.city, booking.state].filter(Boolean).join(", ");
        const locationLine = [_cityState, booking.zip].filter(Boolean).join(" ");
        // Street-only heading: the address fields may hold a full address that
        // already contains the city/state/ZIP. Strip those trailing tokens so
        // the heading shows the street line only and the location lives in the
        // sub-line (no duplication). Safe fallback: show the raw address.
        const streetAddress = (() => {
          if (!address || address === "Property") return address;
          let s = address;
          for (const t of [booking.zip, booking.state, booking.city].filter(Boolean)) {
            s = s.replace(new RegExp(`[,\\s]*${String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), "");
          }
          s = s.replace(/[,\s]+$/, "").trim();
          return s || address;
        })();
        const allItems = [...(catalog?.packages || []), ...(catalog?.services || []), ...(catalog?.addons || [])];
        const pkgIds = booking.packageIds?.length > 0 ? booking.packageIds : (booking.packageId ? [booking.packageId] : []);
        const pkgName = pkgIds[0] ? (productNames[pkgIds[0]] || allItems.find((x) => x.id === pkgIds[0])?.name || null) : null;
        const sqft = booking.squareFootage || booking.sqft;
        const sep = <span className="text-gray-300" aria-hidden>·</span>;
        const actionBtn = "inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white text-[#0F172A] text-[13px] font-semibold hover:bg-gray-50 active:bg-gray-100 transition-colors whitespace-nowrap";
        return (
          <div className="mx-4 lg:mx-7 mt-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              {/* Identity */}
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="[overflow-wrap:anywhere]" style={{ fontSize: 26, fontWeight: 700, color: OV.text, letterSpacing: "-0.4px", lineHeight: 1.2 }}>{streetAddress}</h1>
                  <WorkflowStatusBadge status={wfStatus} size="md" />
                  {balanceDue && booking.remainingBalance > 0 && (
                    <span className="font-semibold rounded-full text-amber-700 bg-amber-50 border border-amber-200" style={{ fontSize: 11, padding: "3px 10px" }}>
                      Balance {formatCurrency(booking.remainingBalance, currency, locale)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-x-2 gap-y-0.5 mt-1 flex-wrap text-gray-500" style={{ fontSize: 13 }}>
                  {locationLine && <span className="[overflow-wrap:anywhere]">{locationLine}</span>}
                  {sqft && <>{locationLine && sep}<span>{sqft.toLocaleString()} sqft</span></>}
                  {propSite.beds && <>{sep}<span>{propSite.beds} BD</span></>}
                  {propSite.baths && <>{sep}<span>{propSite.baths} BA</span></>}
                  {pkgName && <>{sep}<span className="truncate max-w-[180px]">{pkgName}</span></>}
                  {booking.id && <>{sep}<span className="font-medium text-gray-400">#{booking.id.slice(-6).toUpperCase()}</span></>}
                </div>
              </div>

              {/* Primary actions */}
              <div className="flex items-center gap-2 flex-wrap lg:flex-nowrap lg:flex-shrink-0">
                {gallery?.accessToken && tenantSlug ? (
                  <a href={`/${tenantSlug}/gallery/${gallery.accessToken}`} target="_blank" rel="noopener noreferrer"
                    className={`${actionBtn} h-10 lg:h-9 px-3.5 flex-1 lg:flex-none`}>
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /><circle cx="12" cy="12" r="3" /></svg>
                    View Gallery
                  </a>
                ) : (
                  <button onClick={() => setTab("gallery")} className={`${actionBtn} h-10 lg:h-9 px-3.5 flex-1 lg:flex-none`}>
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /><circle cx="12" cy="12" r="3" /></svg>
                    View Gallery
                  </button>
                )}
                <button onClick={openGalleryEditor} className={`${actionBtn} h-10 lg:h-9 px-3.5 flex-1 lg:flex-none`}>
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                  Upload Media
                </button>
                <button onClick={() => setShowDeliver(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#176faa] text-white text-[13px] font-semibold hover:bg-[#21699b] active:opacity-90 transition-colors whitespace-nowrap h-10 lg:h-9 px-4 flex-1 lg:flex-none">
                  {isDelivered ? "Re-Deliver →" : "Deliver →"}
                </button>
                <div className="relative flex-shrink-0">
                  <button onClick={() => setHeaderMenu((v) => !v)} aria-label="More actions" aria-haspopup="true" aria-expanded={headerMenu}
                    className={`${actionBtn} h-10 lg:h-9 w-10 lg:w-9 !px-0 text-gray-500`}>
                    <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
                  </button>
                  {headerMenu && (
                    <>
                      <div className="fixed inset-0 z-20" onClick={() => setHeaderMenu(false)} />
                      <div className="absolute right-0 top-[calc(100%+6px)] z-30 bg-white border border-gray-200 rounded-xl shadow-lg p-1.5" role="menu" style={{ width: "max-content", minWidth: "210px", maxWidth: "min(calc(100vw - 32px), 320px)" }}>
                        {booking.clientEmail && (
                          <a href={`mailto:${booking.clientEmail}`} target="_blank" rel="noopener noreferrer" onClick={() => setHeaderMenu(false)}
                            className="flex items-center gap-2.5 w-full text-left whitespace-nowrap px-3 py-2 rounded-lg text-[13px] text-[#0F172A] hover:bg-gray-50" role="menuitem">
                            <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                            Email client
                          </a>
                        )}
                        {propSite.published && tenantSlug && (
                          <a href={`/${tenantSlug}/property/${id}`} target="_blank" rel="noopener noreferrer" onClick={() => setHeaderMenu(false)}
                            className="flex items-center gap-2.5 w-full text-left whitespace-nowrap px-3 py-2 rounded-lg text-[13px] text-[#0F172A] hover:bg-gray-50" role="menuitem">
                            <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                            View property site
                          </a>
                        )}
                        <Link href={`/dashboard/bookings/${id}/edit`} onClick={() => setHeaderMenu(false)}
                          className="flex items-center gap-2.5 w-full text-left px-3 py-2 rounded-lg text-[13px] text-[#0F172A] hover:bg-gray-50" role="menuitem">
                          <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                          Edit client &amp; booking
                        </Link>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Workflow tracker ──
          Compact single-row tracker on desktop (~44px collapsed): title + the
          seven steps with labels BESIDE their checkmarks on one horizontal line,
          thin connecting lines, and an expandable "Details" panel that holds the
          per-step timestamps/metadata. Mobile keeps the collapsible summary.
          All step/state logic (resolveWorkflowStatus, stepState, activeIdx) is
          unchanged. */}
      <div className="mx-4 lg:mx-7 mt-3 bg-white rounded-[10px] border border-gray-200">
        {/* ── Desktop: single-row tracker ── */}
        <div className="hidden lg:block">
          <div className="flex items-center gap-4 px-[18px] py-2.5">
            <span className="flex-shrink-0" style={{ fontSize: 14, fontWeight: 600, color: "#0F172A" }}>Workflow</span>
            <div className="flex-1 flex items-center min-w-0">
              {STEPS.map((step, i) => {
                const state = isDelivered ? "done" : i < activeIdx ? "done" : i === activeIdx ? "active" : "none";
                const doneConnector = isDelivered || i <= activeIdx;
                return (
                  <div key={i} className="flex items-center min-w-0" style={{ flex: i === 0 ? "0 0 auto" : "1 1 0" }}>
                    {i > 0 && <div className="h-px flex-1 mx-1.5" style={{ background: doneConnector ? "#9cd6b9" : "#e3e8ee" }} />}
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <span className="flex items-center justify-center rounded-full" style={{
                        width: 20, height: 20, fontSize: 11, fontWeight: 700,
                        background: state === "done" ? "#e8f8ef" : state === "active" ? "#287db8" : "#edf1f5",
                        color: state === "done" ? "#087f5b" : state === "active" ? "#fff" : "#8a96a6",
                      }}>{state === "done" ? "✓" : i + 1}</span>
                      <span style={{ fontSize: 11, fontWeight: 600, color: state === "done" ? "#087f5b" : state === "active" ? "#287db8" : "#8a96a6", whiteSpace: "nowrap" }}>{step.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <button onClick={() => setWfExpanded((v) => !v)} className="flex-shrink-0 inline-flex items-center gap-1 font-medium hover:text-[#21699b] transition-colors" style={{ fontSize: 12, color: "#287db8" }} aria-expanded={wfExpanded}>
              Details {wfExpanded ? "▴" : "▾"}
            </button>
          </div>
          {wfExpanded && (
            <div className="px-[18px] pb-3 pt-2.5 border-t border-gray-100">
              {!isDelivered && <p className="mb-2.5" style={{ fontSize: 12, color: "#6B7280" }}>Next: <b style={{ color: "#0F172A" }}>{nextHint}</b></p>}
              <div className="grid grid-cols-7 gap-2">
                {STEPS.map((step, i) => {
                  const state = isDelivered ? "done" : i < activeIdx ? "done" : i === activeIdx ? "active" : "none";
                  return (
                    <div key={i} className="min-w-0">
                      <div style={{ fontSize: 10.5, fontWeight: 600, color: state === "none" ? "#9CA3AF" : "#64748b", textTransform: "uppercase", letterSpacing: "0.04em" }}>{step.label}</div>
                      <div className="truncate" style={{ fontSize: 11.5, color: step.sub ? "#0F172A" : "#CBD5E1" }}>{step.sub || "—"}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── Mobile: collapsible workflow ── */}
        <div className="lg:hidden p-4">
          {!wfExpanded ? (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span style={{ fontSize: 15, fontWeight: 600, color: "#0F172A" }}>
                  {isDelivered ? "Workflow completed" : (STEPS[activeIdx]?.label || "Workflow")}
                </span>
                <span style={{ fontSize: 13, color: "#6B7280" }}>{wfDoneCount}/{STEPS.length}</span>
              </div>
              <div className="w-full rounded-full bg-gray-100 overflow-hidden" style={{ height: 6 }}>
                <div style={{ height: "100%", borderRadius: 9999, background: "#059669", width: `${wfPct}%`, transition: "width .3s" }} />
              </div>
              {!isDelivered && <p className="mt-2.5" style={{ fontSize: 13, color: "#6B7280" }}>Next: <b style={{ color: "#0F172A" }}>{nextHint}</b></p>}
              <button onClick={() => setWfExpanded(true)} className="mt-2 font-semibold text-[#287db8]" style={{ fontSize: 13 }}>View workflow →</button>
            </div>
          ) : (
            <div>
              <ol>
                {STEPS.map((step, i) => {
                  const state = isDelivered ? "done" : i < activeIdx ? "done" : i === activeIdx ? "active" : "none";
                  return (
                    <li key={i} className="flex gap-3 relative pb-4 last:pb-0">
                      {i < STEPS.length - 1 && (
                        <div className="absolute" style={{ left: 13, top: 26, bottom: 0, width: 1.6, background: state === "done" ? "#059669" : "#E5E7EB" }} />
                      )}
                      <div className="w-7 h-7 rounded-full flex items-center justify-center relative z-10 text-xs font-bold flex-shrink-0" style={{
                        background: state === "done" ? "#059669" : "#fff",
                        border: state === "done" ? "1.6px solid #059669" : state === "active" ? "1.6px solid #287db8" : "1.6px solid #E5E7EB",
                        color: state === "done" ? "#fff" : state === "active" ? "#287db8" : "#9CA3AF",
                      }}>{state === "done" ? "✓" : i + 1}</div>
                      <div className="min-w-0 pt-0.5">
                        <p className="break-words" style={{ fontSize: 15, fontWeight: 600, color: state === "none" ? "#9CA3AF" : "#0F172A" }}>{step.label}</p>
                        {step.sub && <p className="text-gray-400 break-words [overflow-wrap:anywhere]" style={{ fontSize: 12 }}>{step.sub}</p>}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <button onClick={() => setWfExpanded(false)} className="mt-1 font-semibold text-[#287db8]" style={{ fontSize: 13 }}>Collapse ↑</button>
            </div>
          )}
        </div>

      </div>

      {/* Sticky Tabs — the strip scrolls horizontally on phones instead of
          overflowing the page; Upload wraps below when space runs out. */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10 mt-4 px-4 sm:px-7">
        {/* Mobile: full-width section selector (preserves every tab + active state) */}
        <div className="lg:hidden py-2.5">
          <select value={tab} onChange={(e) => selectTab(e.target.value)}
            className="input-field w-full" style={{ fontSize: 16 }} aria-label="Listing section">
            {listingTabs.map((t) => (
              <option key={t.id} value={t.id}>{t.label}{t.badge > 0 ? ` (${t.badge})` : ""}</option>
            ))}
          </select>
        </div>
        {/* Desktop: horizontal tab strip (Upload Media now lives in the
            persistent compact header, so it is not duplicated here) */}
        <div className="hidden lg:flex items-center gap-2">
          <div className="flex gap-0 overflow-x-auto whitespace-nowrap min-w-0 flex-1 -mb-px">
            {listingTabs.map((t) => (
              <button key={t.id} onClick={() => selectTab(t.id)}
                style={{ fontSize: 15, fontWeight: tab === t.id ? 600 : 500, borderBottomWidth: 3, color: tab === t.id ? "#287db8" : "#475467", borderBottomColor: tab === t.id ? "#287db8" : "transparent" }}
                className={`flex-shrink-0 px-4 py-3.5 transition-colors flex items-center gap-1.5 ${tab === t.id ? "" : "hover:bg-[#EFF5FB] hover:text-[#176FAA]"}`}>
                {t.label}
                {t.badge > 0 && <span style={{ background: "#ef4444", color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 9999, padding: "1px 6px" }}>{t.badge}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="px-4 lg:px-7 py-5">
        {/* Scheduled delivery banner */}
        {gallery?.scheduledDelivery && ["pending", "processing", "error"].includes(gallery.scheduledDelivery.status) && (() => {
          const status = gallery.scheduledDelivery.status;
          const ts = gallery.scheduledDelivery.scheduledAt;
          const d = ts?.toDate?.() ?? (ts?._seconds ? new Date(ts._seconds * 1000) : new Date(ts));
          const timeStr = isNaN(d?.getTime()) ? null : d.toLocaleString("en-US", {
            month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
          });
          const isPending    = status === "pending";
          const isProcessing = status === "processing";
          const isError      = status === "error";
          const bg    = isError ? "bg-red-50 border-red-200"   : isProcessing ? "bg-amber-50 border-amber-200" : "bg-blue-50 border-blue-200";
          const title = isError ? "text-red-900"               : isProcessing ? "text-amber-900"               : "text-blue-900";
          const sub   = isError ? "text-red-600"               : isProcessing ? "text-amber-600"               : "text-blue-600";
          return (
            <div className={`mb-4 flex items-center justify-between border rounded-lg px-4 py-3 ${bg}`}>
              <div>
                {isProcessing && (
                  <p className={`text-sm font-medium ${title}`}>Sending now…</p>
                )}
                {isPending && (
                  <p className={`text-sm font-medium ${title}`}>
                    Gallery delivery scheduled for {timeStr ?? "—"}
                  </p>
                )}
                {isError && (
                  <p className={`text-sm font-medium ${title}`}>
                    Delivery failed{timeStr ? ` — was scheduled for ${timeStr}` : ""}
                  </p>
                )}
                <p className={`text-xs mt-0.5 ${sub}`}>
                  {isProcessing && "This delivery is being processed — refresh in a moment."}
                  {isPending    && "Email will send automatically at the scheduled time."}
                  {isError      && "An error occurred. Retry to attempt delivery again within 15 min."}
                </p>
              </div>
              <div className="flex gap-3">
                {isPending && (
                  <button onClick={() => { setDeliveryMode("later"); setShowDeliver(true); }}
                    className="text-xs font-medium text-blue-700 hover:underline">Edit</button>
                )}
                {isError && (
                  <button onClick={retryScheduledDelivery}
                    className="text-xs font-medium text-amber-700 hover:underline">Retry</button>
                )}
                {!isProcessing && (
                  <button onClick={cancelScheduledDelivery}
                    className={`text-xs font-medium hover:underline ${isError ? "text-red-600" : "text-red-500"}`}>Cancel</button>
                )}
              </div>
            </div>
          );
        })()}

        {/* ── OVERVIEW TAB ─────────────────────────────────────────────────── */}
        {tab === "overview" && (
          <div className="flex flex-col gap-4">
            {/* ─────────────────────────────────────────────────────────────
                SECTION 1 — Client & Project
                Section header (title + Edit client / Add agent) · one contacts
                row with the primary client and any additional agents side by
                side, divided subtly and wrapping naturally · an optional project
                note row. Send Portal Access stays removed; empty agents/notes
                render nothing. ──────────────────────────────────────────── */}
            {(() => {
              const fmtPhone = (p) => {
                const d = String(p || "").replace(/\D/g, "");
                if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
                if (d.length === 11 && d[0] === "1") return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
                return p;
              };
              const savedAgents = Array.isArray(booking.additionalClients) ? booking.additionalClients.filter((a) => a?.email) : [];
              const Contact = ({ name, email, phone, role, accent }) => (
                <div className="flex items-center gap-3 min-w-0">
                  <div className="rounded-full flex items-center justify-center text-white font-semibold flex-shrink-0" style={{ width: 40, height: 40, fontSize: 14, background: accent }}>
                    {(name || email || "?").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div style={{ ...ovLabel, marginBottom: 1 }}>{role}</div>
                    <div className="truncate" style={ovValue}>{name || email}</div>
                    <div className="flex items-center gap-x-2 flex-wrap mt-0.5" style={{ fontSize: 13, color: OV.textSecondary }}>
                      {email && <a href={`mailto:${email}`} target="_blank" rel="noopener noreferrer" className="hover:text-[#287db8] truncate [overflow-wrap:anywhere]">{email}</a>}
                      {email && phone && <span style={{ color: OV.divider }} aria-hidden>·</span>}
                      {phone && <a href={`tel:${phone}`} className="hover:text-[#287db8] whitespace-nowrap">{fmtPhone(phone)}</a>}
                    </div>
                  </div>
                </div>
              );
              return (
                <div className={`rounded-[10px] border overflow-hidden ${productionOutstanding ? "order-3" : "order-2"}`}
                  style={{ background: OV.cardBg, borderColor: OV.cardBorder }}>
                  <OvHeader icon="users" title="Client & project">
                    <Link href={`/dashboard/bookings/${id}/edit`} className="hover:opacity-70 transition-opacity" style={ovAction}>Edit client</Link>
                    <button onClick={() => setAgentsEditOpen(true)} className="hover:opacity-70 transition-opacity" style={ovAction}>
                      {savedAgents.length ? "Edit agents" : "+ Add agent"}
                    </button>
                  </OvHeader>
                  <div className="px-5 py-4">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                      <Contact name={booking.clientName} email={booking.clientEmail} phone={booking.clientPhone} role="Primary client" accent="#287db8" />
                      {savedAgents.map((a, i) => (
                        <div key={i} className="flex items-center gap-6">
                          <div className="w-px self-stretch" style={{ minHeight: 42, background: OV.divider }} />
                          <Contact name={a.name} email={a.email} phone={a.phone} role="Additional agent" accent="#7c93a8" />
                        </div>
                      ))}
                    </div>
                    <AdditionalAgentsEditor
                      hideReadonly
                      open={agentsEditOpen}
                      onClose={() => setAgentsEditOpen(false)}
                      value={booking.additionalClients}
                      saving={saving}
                      agents={agents}
                      onSaveCustomer={saveCustomer}
                      onSave={(clean) => patchBooking({ additionalClients: clean })}
                    />
                  </div>
                  {booking.notes && (
                    <div className="px-5 py-3 border-t flex items-start gap-2.5" style={{ borderColor: OV.divider, background: OV.headerBg }}>
                      <span className="flex-shrink-0" style={{ ...ovLabel }}>Project note</span>
                      <span className="leading-relaxed [overflow-wrap:anywhere]" style={{ fontSize: 13, color: OV.text }}>{booking.notes}</span>
                      <Link href={`/dashboard/bookings/${id}/edit`} className="ml-auto flex-shrink-0 hover:opacity-70" style={ovAction}>Edit</Link>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* ─────────────────────────────────────────────────────────────
                SECTION 2 — Shoot Details & Team (full-width)
                Shoot Date & Time | Photographer | QC Reviewer share ONE
                responsive row (3-col grid) on desktop. Compact action row
                below. Appointments, weather, schedule-approval preserved.
                ───────────────────────────────────────────────────────── */}
            <div className={`rounded-[10px] border overflow-hidden ${productionOutstanding ? "order-2" : "order-3"}`}
              style={{ background: OV.cardBg, borderColor: OV.cardBorder }}>
              <OvHeader icon="calendar" title="Shoot details & team">
                {booking.status !== "cancelled" && (
                  <button type="button"
                    onClick={() => { setReschedApptIdx("add"); setReschedDate(""); setReschedTime(""); setWaiveReschedFee(false); setNotifyResched(true); setShowReschedModal(true); }}
                    className="hover:opacity-70 transition-opacity" style={ovAction}>
                    {booking.shootDate ? "+ Add appointment" : "+ Set appointment"}
                  </button>
                )}
              </OvHeader>
              <div className="px-5 py-4">
              {/* Date | Photographer | QC — single row on desktop, divided */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-4">
                {/* shoot date */}
                <div className="min-w-0">
                  <div style={{ ...ovLabel, marginBottom: 4 }} className="flex items-center gap-1.5">
                    <SectionIcon name="calendar" size={14} color={OV.textMuted} />
                    Shoot date &amp; time
                  </div>
                  <div className="flex items-center gap-2 flex-wrap" style={ovValue}>
                    {booking.status === "cancelled"
                      ? <>
                          {shootDateDisplay && (
                            <span className="text-gray-400 line-through font-normal">
                              {shootDateDisplay}{booking.shootTime ? ` · ${valToLabel(booking.shootTime)}` : ""}
                            </span>
                          )}
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-500">Cancelled</span>
                        </>
                      : booking.workflowStatus === "postponed"
                        ? <span className="text-amber-600 font-semibold">Postponed — awaiting new date</span>
                        : booking.shootDate
                          ? <>{shootDateDisplay}{booking.shootTime ? ` · ${valToLabel(booking.shootTime)}` : ""}</>
                          : <>
                              <span className="text-gray-400 font-normal">Not set</span>
                              <button type="button"
                                onClick={() => { setReschedApptIdx(null); setReschedDate(""); setReschedTime(""); setWaiveReschedFee(false); setNotifyResched(true); setShowReschedModal(true); }}
                                className="text-[11px] text-[#287db8] font-semibold">Set date</button>
                            </>}
                  </div>
                </div>
                {/* photographer */}
                <div className="min-w-0 sm:border-l sm:pl-5" style={{ borderColor: OV.divider }}>
                  <div style={{ ...ovLabel, marginBottom: 4 }} className="flex items-center gap-1.5">
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke={OV.textMuted} strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                    Photographer
                  </div>
                  {showAssignPicker ? (
                    <div className="flex items-center gap-2">
                      <select
                        className="input-field flex-1 text-xs"
                        defaultValue={booking.photographerId || ""}
                        onChange={async (e) => {
                          const val = e.target.value;
                          if (val === "__me__") {
                            const u = auth.currentUser;
                            await patchBooking({ photographerId: u?.uid || "", photographerName: u?.displayName || u?.email || "Me", photographerEmail: u?.email || "" });
                          } else if (val === "") {
                            await patchBooking({ photographerId: "", photographerName: "", photographerEmail: "" });
                          } else {
                            const m = teamMembers.find((x) => x.id === val);
                            if (m) await patchBooking({ photographerId: m.id, photographerName: m.name, photographerEmail: m.email || "" });
                          }
                          setShowAssignPicker(false);
                        }}>
                        <option value="">Unassigned (skip for now)</option>
                        <option value="__me__">Assign me ({auth.currentUser?.email})</option>
                        {teamMembers.filter((m) => m.active !== false).map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      <button onClick={() => setShowAssignPicker(false)} className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2" style={ovValue}>
                      {photographerDisplay || <span style={{ fontWeight: 400, color: OV.textMuted }}>Unassigned</span>}
                      <button type="button" onClick={() => setShowAssignPicker(true)} className="hover:opacity-70" style={ovAction}>
                        {photographerDisplay ? "Reassign" : "Assign"}
                      </button>
                    </div>
                  )}
                </div>
                {/* QC reviewer — same row; only when the team uses QC */}
                {(qcMode === "assign" || teamMembers.some((m) => m.isQc === true)) && (
                  <div className="min-w-0 sm:border-l sm:pl-5 lg:border-l lg:pl-5" style={{ borderColor: OV.divider }}>
                    <div style={{ ...ovLabel, marginBottom: 4 }} className="flex items-center gap-1.5">
                      <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke={OV.textMuted} strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      QC reviewer
                    </div>
                    {showQcPicker ? (
                      <div className="flex items-center gap-2">
                        <select
                          className="input-field flex-1 text-xs"
                          defaultValue={booking.qcId || ""}
                          onChange={async (e) => {
                            const val = e.target.value;
                            if (val === "") {
                              await patchBooking({ qcId: "", qcName: "", qcEmail: "" });
                            } else {
                              const m = teamMembers.find((x) => x.id === val);
                              if (m) await patchBooking({ qcId: m.id, qcName: m.name, qcEmail: m.email || "" });
                            }
                            setShowQcPicker(false);
                          }}>
                          <option value="">Unassigned (no QC)</option>
                          {teamMembers.filter((m) => m.isQc === true && m.active !== false).map((m) => (
                            <option key={m.id} value={m.id}>{m.name}</option>
                          ))}
                        </select>
                        <button onClick={() => setShowQcPicker(false)} className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2" style={ovValue}>
                        {qcDisplay || <span style={{ fontWeight: 400, color: OV.textMuted }}>Unassigned</span>}
                        <button type="button" onClick={() => setShowQcPicker(true)} className="hover:opacity-70" style={ovAction}>
                          {qcDisplay ? "Reassign" : "Assign"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className={`space-y-0 ${(booking.additionalAppointments || []).length > 0 ? "mt-4 pt-4 border-t border-gray-100" : "mt-2"}`}>
                {/* weather */}
                {showWeather && (booking.shootDate || booking.preferredDate) && (booking.fullAddress || booking.address) && (
                  <div className="pt-2.5">
                    <WeatherWidget
                      address={[booking.fullAddress || booking.address, booking.city, booking.state, booking.zip].filter(Boolean).join(", ")}
                      date={(booking.shootDate || booking.preferredDate).split("T")[0]}
                      lat={booking.lat || undefined} lng={booking.lng || undefined} unit={tempUnit} />
                  </div>
                )}
                {/* Appointments — the primary shoot (Appt 1) plus any additional,
                    numbered together so multi-appointment bookings read clearly. */}
                <div className={(booking.additionalAppointments || []).length > 0 ? "pt-2.5 space-y-1.5" : ""}>
                  {(booking.additionalAppointments || []).length > 0 && (
                    <>
                      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Appointments</p>
                      <div className="flex items-center justify-between py-1">
                        <span className="text-[12px] text-gray-600"><span className="font-semibold text-gray-400">Appt 1:</span> {booking.shootDate ? `${new Date(booking.shootDate.split("T")[0] + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}${booking.shootTime ? ` · ${valToLabel(booking.shootTime)}` : ""}` : "Not set"}</span>
                        <button type="button"
                          onClick={() => { setReschedApptIdx(null); setReschedDate(booking.shootDate?.split?.("T")?.[0] || ""); setReschedTime(booking.shootTime || ""); setWaiveReschedFee(false); setNotifyResched(true); setShowReschedModal(true); }}
                          className="text-[11px] text-[#287db8] font-semibold flex-shrink-0">Edit</button>
                      </div>
                    </>
                  )}
                  {(booking.additionalAppointments || []).map((appt, i) => (
                    <div key={i} className="flex items-center justify-between py-1">
                      <span className="text-[12px] text-gray-500">Appt {i + 2}: {appt.date ? new Date(appt.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "TBD"}{appt.time ? ` · ${valToLabel(appt.time)}` : ""}</span>
                      <span className="flex items-center gap-2.5 flex-shrink-0">
                        <button type="button" onClick={() => { setReschedApptIdx(i); setReschedDate(appt.date || ""); setReschedTime(appt.time || ""); setWaiveReschedFee(false); setNotifyResched(true); setShowReschedModal(true); }} className="text-[11px] text-[#287db8] font-semibold">Edit</button>
                        <button type="button"
                          onClick={async () => {
                            if (!confirm(`Remove appointment ${i + 2}?`)) return;
                            const updated = (booking.additionalAppointments || []).filter((_, idx) => idx !== i);
                            await patchBooking({ additionalAppointments: updated });
                            try {
                              const token = await auth.currentUser?.getIdToken();
                              await fetch(`/api/dashboard/bookings/${id}/push-gcal`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
                            } catch {}
                            toast("Appointment removed.");
                          }}
                          className="text-gray-300 hover:text-red-400 text-sm leading-none" title="Remove">✕</button>
                      </span>
                    </div>
                  ))}
                </div>
                {/* LEGACY: kept for schedule-approval flow */}
                {(booking.preferredDate || booking.preferredTime) && false && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-xs hidden">
                    <p className="font-semibold text-amber-800 mb-0.5">Client Requested</p>
                    <p className="text-amber-700">
                      {booking.preferredDate
                        ? new Date(booking.preferredDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })
                        : "No date specified"}
                      {booking.preferredTime && ` · ${
                        booking.preferredTime === "morning"   ? "Morning (8am–12pm)" :
                        booking.preferredTime === "afternoon" ? "Afternoon (12pm–5pm)" :
                        booking.preferredTime === "flexible"  ? "Flexible / Any time" :
                        booking.preferredTimeSpecific         ? `Specific time: ${booking.preferredTimeSpecific}` :
                        booking.preferredTime
                      }`}
                    </p>
                  </div>
                )}

                {/* Schedule Approval Panel */}
                {catalog?.bookingConfig?.requireScheduleApproval && booking.scheduleApprovalStatus !== "confirmed" && booking.preferredDate && (() => {
                  const reqDate = new Date(booking.preferredDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
                  const reqTime = booking.preferredTime;
                  async function handleConfirm() {
                    setSchedApprovalSaving(true);
                    setSchedApprovalMsg("");
                    try {
                      const token = await auth.currentUser.getIdToken();
                      const res = await fetch(`/api/dashboard/bookings/${id}/confirm-schedule`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                        body: JSON.stringify({ action: "confirm" }),
                      });
                      if (res.ok) {
                        setBooking((b) => ({ ...b, scheduleApprovalStatus: "confirmed", shootDate: b.preferredDate, shootTime: b.preferredTime }));
                        setSchedApprovalMsg("Time confirmed. Agent notified by email.");
                      } else {
                        setSchedApprovalMsg("Failed to confirm. Please try again.");
                      }
                    } catch { setSchedApprovalMsg("Something went wrong."); }
                    setSchedApprovalSaving(false);
                  }
                  async function handlePropose() {
                    if (!schedApprovalDate || !schedApprovalTime) {
                      setSchedApprovalMsg("Enter a new date and time to propose.");
                      return;
                    }
                    setSchedApprovalSaving(true);
                    setSchedApprovalMsg("");
                    try {
                      const token = await auth.currentUser.getIdToken();
                      const res = await fetch(`/api/dashboard/bookings/${id}/confirm-schedule`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                        body: JSON.stringify({ action: "propose", shootDate: schedApprovalDate, shootTime: schedApprovalTime }),
                      });
                      if (res.ok) {
                        setBooking((b) => ({ ...b, scheduleApprovalStatus: "confirmed", shootDate: schedApprovalDate, shootTime: schedApprovalTime }));
                        setSchedApprovalMsg("New time confirmed. Agent notified by email.");
                      } else {
                        setSchedApprovalMsg("Failed to save. Please try again.");
                      }
                    } catch { setSchedApprovalMsg("Something went wrong."); }
                    setSchedApprovalSaving(false);
                  }
                  return (
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-start gap-2">
                        <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-blue-500 flex-shrink-0 mt-0.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                        <div>
                          <p className="text-xs font-semibold text-blue-800">Schedule approval required</p>
                          <p className="text-xs text-blue-600 mt-0.5">
                            Agent requested: <strong>{reqDate}{reqTime ? ` at ${reqTime}` : ""}</strong>. Confirm this time or propose a different one.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleConfirm}
                          disabled={schedApprovalSaving}
                          className="text-xs bg-blue-600 text-white font-semibold px-3 py-1.5 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                        >
                          {schedApprovalSaving ? "Saving..." : "Confirm this time"}
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-[10px] text-blue-600 font-semibold uppercase tracking-wide">Or propose a different time</p>
                        <div className="flex gap-2">
                          <input
                            type="date"
                            value={schedApprovalDate}
                            onChange={(e) => setSchedApprovalDate(e.target.value)}
                            className="input-field text-xs flex-1"
                          />
                          <input
                            type="time"
                            value={schedApprovalTime}
                            onChange={(e) => setSchedApprovalTime(e.target.value)}
                            className="input-field text-xs w-32"
                          />
                          <button
                            type="button"
                            onClick={handlePropose}
                            disabled={schedApprovalSaving}
                            className="text-xs bg-[#0F172A] text-white font-semibold px-3 py-1.5 rounded-lg hover:bg-[#0F172A]/80 transition-colors disabled:opacity-50 whitespace-nowrap"
                          >
                            {schedApprovalSaving ? "Saving..." : "Send new time"}
                          </button>
                        </div>
                        {schedApprovalMsg && (
                          <p className={`text-xs font-medium ${schedApprovalMsg.includes("notified") ? "text-emerald-600" : "text-red-500"}`}>
                            {schedApprovalMsg}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Appointment actions */}
                {booking.status === "cancelled" ? (
                  <div className="pt-4 mt-2 border-t border-gray-100 flex flex-wrap items-center gap-3">
                    <span className="text-[13px] text-red-500 font-medium">This booking is cancelled.</span>
                    <button type="button"
                      onClick={async () => { if (!confirm("Reactivate this booking?")) return; await patchBooking({ status: "requested", hidden: false }); setBooking((b) => ({ ...b, status: "requested", hidden: false })); }}
                      className="inline-flex items-center gap-2 text-sm font-semibold px-4 py-2.5 rounded-lg border border-[#287db8]/30 text-[#287db8] hover:bg-[#287db8]/5 transition-colors">
                      Reactivate booking
                    </button>
                  </div>
                ) : (
                  <div className="mt-4 px-4 py-2.5 rounded-[10px] border flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
                    style={{ background: OV.headerBg, borderColor: OV.cardBorder }}>
                    {/* Production status — read indicator */}
                    <div className="flex items-center gap-2 min-w-0">
                      <span style={{ ...ovLabel }}>Production status</span>
                      <WorkflowStatusBadge status={wfStatus} size="xs" />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                    {/* Re-push every appointment to the photographer's Google Calendar. */}
                    {booking.photographerId && (booking.shootDate || booking.preferredDate) && (
                      <button type="button" onClick={syncToCalendar} disabled={syncingGcal}
                        className="inline-flex items-center gap-1.5 text-[13px] font-medium h-9 px-3 rounded-lg text-[#287db8] hover:bg-[#287db8]/5 transition-colors disabled:opacity-50">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                        {syncingGcal ? "Syncing…" : "Sync to Calendar"}
                      </button>
                    )}
                    {/* Reschedule — primary action (also how a postponed shoot gets a new date) */}
                    <button type="button"
                      onClick={() => { setReschedApptIdx(null); setReschedDate(booking.shootDate?.split?.("T")?.[0] || ""); setReschedTime(booking.shootTime || ""); setWaiveReschedFee(false); setNotifyResched(true); setShowReschedModal(true); }}
                      className="inline-flex items-center gap-2 text-[13px] font-semibold h-9 px-3.5 rounded-lg border border-[#287db8]/30 text-[#287db8] hover:bg-[#287db8]/5 transition-colors bg-white">
                      <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                      {booking.workflowStatus === "postponed" || !booking.shootDate ? "Set new date" : "Reschedule"}
                    </button>
                    {/* Secondary actions tucked behind More ▾ (no permanently visible red Cancel) */}
                    <div className="relative">
                      <button type="button" onClick={() => setShootMoreMenu((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-[13px] font-semibold h-9 px-3.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors bg-white">
                        More
                        <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" className={`transition-transform ${shootMoreMenu ? "rotate-180" : ""}`}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                      </button>
                      {shootMoreMenu && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => setShootMoreMenu(false)} />
                          {/* Opens upward and right-aligned: the card clips overflow
                              for its rounded corners, and this button sits at the
                              card's bottom-right corner, so a menu that opened down or
                              to the right would be cut off. */}
                          <div className="absolute right-0 bottom-full mb-1 z-20 bg-white border border-gray-200 rounded-lg shadow-lg py-1" style={{ width: "max-content", minWidth: "190px", maxWidth: "min(calc(100vw - 32px), 280px)" }}>
                            {booking.workflowStatus !== "postponed" && booking.shootDate && (
                              <button type="button"
                                onClick={() => { setShootMoreMenu(false); postponeBooking(); }}
                                className="w-full flex items-center gap-2 whitespace-nowrap px-3 py-2 text-[13px] font-medium text-amber-700 hover:bg-amber-50 transition-colors text-left">
                                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
                                Postpone shoot
                              </button>
                            )}
                            <button type="button"
                              onClick={() => { setShootMoreMenu(false); cancelBooking(); }}
                              className="w-full flex items-center gap-2 whitespace-nowrap px-3 py-2 text-[13px] font-medium text-red-500 hover:bg-red-50 transition-colors text-left">
                              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                              Cancel booking
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                    </div>
                  </div>
                )}
              </div>
              </div>
            </div>

            {/* ─────────────────────────────────────────────────────────────
                SECTION 3 — Services & Payment (full-width, merged)
                Services ordered + payment summary + manual fulfillment in one
                section. Payment block is revenue-gated; all controls preserved
                (editable Collected, status select, balance resync, fulfillment).
                ───────────────────────────────────────────────────────── */}
            {(((booking.packageIds?.length > 0 || booking.packageId) || booking.serviceIds?.length > 0 || booking.addonIds?.length > 0 || booking.customLineItems?.length > 0) || canViewRevenue) && (
              <div className="rounded-[10px] border overflow-hidden order-4" style={{ background: OV.cardBg, borderColor: OV.cardBorder }}>
                <OvHeader icon="creditCard" title="Services & payment">
                  {canViewRevenue && (
                    <button onClick={() => setTab("orders")} className="hover:opacity-70 transition-opacity" style={ovAction}>Payment details →</button>
                  )}
                </OvHeader>
                {/* Services ordered — prototype `.orders` line-item grid */}
                {(() => {
                  const allItems = [
                    ...(catalog?.packages || []),
                    ...(catalog?.services  || []),
                    ...(catalog?.addons    || []),
                  ];
                  const findItem = (id) => allItems.find((x) => x.id === id);
                  const nameOf = (id) => productNames[id] || findItem(id)?.name || "Removed product";
                  const pkgIds = booking.packageIds?.length > 0 ? booking.packageIds : (booking.packageId ? [booking.packageId] : []);
                  // Per-line prices are shown ONLY for custom line items, which store
                  // their own billed amount. Catalog list prices are NOT the amount
                  // billed on a given booking (packages bundle items, add-ons can be
                  // included/discounted), so showing them would not reconcile to the
                  // authoritative Order total. Catalog items render name-only.
                  const lineItems = [
                    ...pkgIds.map((id) => ({ name: nameOf(id), price: null })),
                    ...(booking.serviceIds || []).map((id) => ({ name: nameOf(id), price: null })),
                    ...(booking.addonIds   || []).map((id) => ({ name: nameOf(id), price: null })),
                    ...(booking.customLineItems || []).map((l) => ({ name: l.label, price: l.price == null ? null : Number(l.price) })),
                  ];
                  return lineItems.length ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" style={{ gap: 16, padding: "14px 18px" }}>
                      {lineItems.map((li, i) => (
                        <div key={i} className="flex justify-between items-center gap-2 flex-wrap min-w-0" style={{ fontSize: 13, color: OV.text }}>
                          <span className="min-w-0">{li.name}</span>
                          {canViewRevenue && li.price != null && (
                            <strong style={{ fontWeight: 650, fontVariantNumeric: "tabular-nums" }}>{formatCurrency(li.price, currency, locale)}</strong>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-400" style={{ padding: "14px 18px" }}>No services recorded on this booking.</p>
                  );
                })()}

                {/* sectionfoot — order total + payment status · fulfillment */}
                <div className="flex items-center justify-between gap-2.5 flex-wrap border-t" style={{ borderColor: OV.divider, background: "#fafbfd", padding: "9px 18px" }}>
                  <div className="flex items-center gap-3 flex-wrap">
                    {canViewRevenue ? (
                      <>
                        <span style={ovLabel}>Order total</span>
                        <strong style={{ fontSize: 17, letterSpacing: "-0.5px", fontWeight: 650, color: OV.text, marginRight: 5, fontVariantNumeric: "tabular-nums" }}>{formatCurrency(bookingTotal, currency, locale)}</strong>
                        <select
                          value={booking.paidInFull || booking.balancePaid ? "paid_full" : booking.depositPaid ? "deposit_paid" : "unpaid"}
                          disabled={userRole === "manager"}
                          onChange={(e) => {
                            const v = e.target.value;
                            // Drive everything off the collected amount so the balance
                            // stays accurate and consistent with the Collected field.
                            if (v === "paid_full")         setCollectedAmount(bookingTotal);
                            else if (v === "deposit_paid") setCollectedAmount(amountCollected > 0 ? amountCollected : (Number(booking.depositAmount) || 0));
                            else                           setCollectedAmount(0);
                          }}
                          className="rounded-md bg-white disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ border: `1px solid ${OV.cardBorder}`, padding: "5px 8px", fontSize: 12, color: (accurateBalance <= 0 ? OV.green : OV.amber) }}>
                          <option value="unpaid">○ Unpaid</option>
                          <option value="deposit_paid">◑ Deposit Paid</option>
                          <option value="paid_full">✓ Paid in Full</option>
                        </select>
                      </>
                    ) : (
                      <span style={ovLabel}>Order details are restricted for your role.</span>
                    )}
                  </div>
                  {/* Fulfillment — chip + mark link (studio's final say) */}
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 rounded-[5px] font-semibold px-2 py-1" style={{ fontSize: 11, background: wfStatus === "fulfilled" ? OV.greenBg : "#e7f1fa", color: wfStatus === "fulfilled" ? OV.green : "#226a9e" }}>
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: "currentColor" }} />
                      {wfStatus === "fulfilled" ? "Fulfilled" : "In progress"}
                    </span>
                    <button onClick={() => setFulfilled(wfStatus !== "fulfilled")} disabled={markingFulfilled}
                      className="hover:underline disabled:opacity-60" style={ovAction}>
                      {wfStatus === "fulfilled" ? "Mark in progress" : "Mark fulfilled"}
                    </button>
                  </div>
                </div>

                {/* Revenue detail — collected / balance / tip / discount (preserved
                    production controls, laid out in the prototype's muted idiom) */}
                {canViewRevenue && (
                  <div className="flex items-center gap-x-6 gap-y-2 flex-wrap border-t" style={{ borderColor: OV.divider, padding: "10px 18px" }}>
                    {/* Collected — editable single source of truth for the balance */}
                    <div className="flex items-center gap-2">
                      <span style={ovLabel}>Collected</span>
                      {editingCollected ? (
                        <span className="flex items-center gap-1">
                          <span style={{ fontSize: 13, color: OV.textMuted }}>{currency === "USD" ? "$" : ""}</span>
                          <input type="number" min="0" step="0.01" value={collectedDraft} autoFocus
                            onChange={(e) => setCollectedDraft(e.target.value)}
                            className="input-field text-xs" style={{ width: 80, height: 28 }} />
                          <button onClick={async () => { await setCollectedAmount(collectedDraft); setEditingCollected(false); }}
                            className="text-[11px] font-semibold text-white bg-[#176faa] rounded px-2 py-1">Save</button>
                          <button onClick={() => setEditingCollected(false)} className="text-[11px] text-gray-400">✕</button>
                        </span>
                      ) : (
                        <button onClick={() => { setCollectedDraft(String(amountCollected || "")); setEditingCollected(true); }}
                          className="flex items-center gap-1.5 group" style={{ fontSize: 14, fontWeight: 650, color: OV.green, fontVariantNumeric: "tabular-nums" }}>
                          {formatCurrency(amountCollected, currency, locale)}
                          <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" strokeWidth="2" className="opacity-60 group-hover:opacity-100"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span style={ovLabel}>Balance</span>
                      <strong style={{ fontSize: 14, fontWeight: 650, color: accurateBalance <= 0 ? OV.green : OV.amber, fontVariantNumeric: "tabular-nums" }}>
                        {accurateBalance <= 0 ? "Paid" : formatCurrency(accurateBalance, currency, locale)}
                      </strong>
                    </div>
                    {booking.tipAmount > 0 && (
                      <div className="flex items-center gap-2">
                        <span style={ovLabel}>Tip</span>
                        <strong style={{ fontSize: 14, fontWeight: 650, color: OV.green, fontVariantNumeric: "tabular-nums" }}>+{formatCurrency(booking.tipAmount, currency, locale)}</strong>
                      </div>
                    )}
                    {promoDiscount > 0 && (
                      <div className="flex items-center gap-2">
                        <span style={ovLabel}>Discount{booking.promoCode ? ` (${booking.promoCode})` : ""}</span>
                        <strong style={{ fontSize: 14, fontWeight: 650, color: OV.green, fontVariantNumeric: "tabular-nums" }}>−{formatCurrency(promoDiscount, currency, locale)}</strong>
                      </div>
                    )}
                  </div>
                )}

                {/* Balance warnings — revenue-gated */}
                {canViewRevenue && balanceMismatch && (
                  <div className="border-t" style={{ borderColor: OV.divider, padding: "12px 18px", background: "#FEF2F2" }}>
                    <p className="font-bold" style={{ fontSize: 12, color: "#B91C1C" }}>Balance needs updating</p>
                    <p style={{ fontSize: 11, color: "#B91C1C", marginTop: 2 }}>
                      The client is currently set to owe {formatCurrency(storedBalance, currency, locale)}, but after payments collected the real balance is {formatCurrency(accurateBalance, currency, locale)}. Update it so they&apos;re charged the correct amount.
                    </p>
                    <button onClick={recalcBalance} disabled={saving}
                      className="mt-2 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#B91C1C] text-white hover:bg-[#991B1B] transition-colors disabled:opacity-50">
                      {saving ? "Updating…" : `Update balance to ${formatCurrency(accurateBalance, currency, locale)}`}
                    </button>
                  </div>
                )}
                {canViewRevenue && balanceDue && !balanceMismatch && booking.remainingBalance > 0 && (
                  <div className="border-t" style={{ borderColor: OV.divider, padding: "12px 18px", background: "#fff4df" }}>
                    <p className="font-bold" style={{ fontSize: 12, color: OV.amber }}>Balance outstanding</p>
                    <p style={{ fontSize: 11, color: OV.amber, marginTop: 2 }}>Collected automatically on delivery</p>
                  </div>
                )}
              </div>
            )}

            {/* ─────────────────────────────────────────────────────────────
                SECTION 4 — Media & Deliverables (full-width horizontal)
                Compact counts + delivery status + gallery actions. No oversized
                stat cards. ──────────────────────────────────────────────── */}
            {(() => {
              const totalAssets = images.length + videos.length + (gallery?.floorPlans || []).length + (gallery?.attachedFiles || []).length;
              const mediaIcon = {
                image:     <><rect width="18" height="18" x="3" y="3" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" /></>,
                video:     <><path d="m22 8-6 4 6 4V8Z" /><rect width="14" height="12" x="2" y="6" rx="2" /></>,
                floorPlan: <><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M3 9h6V3M15 3v6h6M9 21v-6h6v6" /></>,
                file:      <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" /></>,
                layers:    <><path d="m12 2 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5M3 17l9 5 9-5" /></>,
              };
              // Prototype shows 4 media counts; the overall asset total is surfaced
              // as text beside the delivery chip (`assetstatus`), not as a 5th stat.
              const counts = [
                { v: images.length,                         l: "Photos",      i: "image" },
                { v: videos.length,                         l: "Videos",      i: "video" },
                { v: (gallery?.floorPlans || []).length,    l: "Floor plans", i: "floorPlan" },
                { v: (gallery?.attachedFiles || []).length, l: "Documents",   i: "file" },
              ];
              return (
                <div className="rounded-[10px] border overflow-hidden order-5" style={{ background: OV.cardBg, borderColor: OV.cardBorder }}>
                  <OvHeader icon="images" title="Media & deliverables">
                    <button onClick={() => setTab("gallery")} className="hover:opacity-70 transition-opacity" style={ovAction}>View gallery →</button>
                  </OvHeader>
                  <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-5">
                    {/* Horizontal stats — icon + number + label, divided */}
                    <div className="flex flex-wrap items-center flex-1 min-w-0">
                      {counts.map((c, idx) => (
                        <div key={c.l} className={`flex items-center gap-2.5 py-1 pr-6 ${idx > 0 ? "pl-6 border-l" : ""}`} style={idx > 0 ? { borderColor: OV.divider } : undefined}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={c.strong ? OV.blue : OV.textMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">{mediaIcon[c.i]}</svg>
                          <div className="flex items-baseline gap-1.5">
                            <span style={{ fontSize: c.strong ? 20 : 19, fontWeight: 600, color: OV.text, fontVariantNumeric: "tabular-nums" }}>{c.v}</span>
                            <span style={{ fontSize: 13, color: OV.textSecondary }}>{c.l}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    {/* Delivery status — asset total + separated badge (prototype assetstatus) */}
                    <div className="flex items-center gap-3 lg:flex-shrink-0 lg:border-l lg:pl-5" style={{ borderColor: OV.divider }}>
                      <span style={{ fontSize: 13, color: OV.textMuted }}>{totalAssets} assets</span>
                      <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 py-1.5 rounded-lg ${gallery?.delivered ? "bg-green-50 text-green-700 border border-green-200" : gallery?.unlocked ? "bg-blue-50 text-blue-700 border border-blue-200" : "bg-amber-50 text-amber-700 border border-amber-200"}`}>
                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${gallery?.delivered ? "bg-green-500" : gallery?.unlocked ? "bg-blue-500" : "bg-amber-400"}`} />
                        {gallery?.delivered ? "Delivered" : gallery?.unlocked ? "Unlocked for preview" : "Not yet delivered"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ─────────────────────────────────────────────────────────────
                SECTION 5 — Delivery Readiness (CONTEXTUAL)
                Hidden once the gallery is delivered (no stale checklist on a
                completed listing). While still in flight, a compact horizontal
                checklist plus a prominent deliver action.
                ───────────────────────────────────────────────────────── */}
            {!isDelivered && (() => {
              // Prototype `.readiness` bar: amber until every check passes, then
              // the green `.ok` variant. Thin green progress line, inline check
              // list, and the deliver action on the right.
              const doneCount = readinessItems.filter((i) => i.done).length;
              const allReady = readinessItems.length > 0 && doneCount === readinessItems.length;
              return (
                <div className="flex justify-between items-center gap-3.5 flex-wrap rounded-[10px] border order-1"
                  style={{ padding: "10px 14px", background: allReady ? "#f1fbf5" : "#fffaf0", borderColor: allReady ? "#cceada" : "#efdfb9" }}>
                  <div className="min-w-0">
                    <h3 style={{ fontSize: 14, fontWeight: 650, color: OV.text }}>
                      Delivery readiness <span style={{ color: OV.textMuted, fontWeight: 500 }}>· {doneCount}/{readinessItems.length} checks</span>
                    </h3>
                    <div className="overflow-hidden rounded-[10px]" style={{ height: 4, background: "#e9e2d2", marginTop: 8, maxWidth: 160 }}>
                      <span className="block h-full" style={{ background: OV.green, width: `${readinessPct}%` }} />
                    </div>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    {readinessItems.map((item, i) => (
                      <span key={i} className="flex items-center gap-1.5" style={{ fontSize: 12, color: item.done ? OV.green : OV.amber }}>
                        <span>{item.done ? "✓" : "○"}</span>{item.label}
                      </span>
                    ))}
                  </div>
                  <button onClick={() => setShowDeliver(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#176faa] text-white text-[13px] font-semibold hover:bg-[#21699b] transition-colors whitespace-nowrap h-9 px-4 flex-shrink-0">
                    Deliver Gallery →
                  </button>
                </div>
              );
            })()}
          </div>
        )}

        {/* ── PAYMENTS TAB ─────────────────────────────────────────── */}
        {tab === "orders" && (
          // Full-width horizontal layout (matches Overview / header / workflow
          // width). Styles are scoped by prefixing every rule with `.pay-v2`,
          // so nothing leaks into other tabs. Business logic is unchanged.
          <div className="pay-v2">
          {(() => {
            // Tolerate Firestore Timestamps ({_seconds}) alongside ISO strings.
            const parseD = (v) => { if (!v) return null; const d = v?.toDate?.() ?? (v?._seconds ? new Date(v._seconds * 1000) : new Date(v)); return (d && !isNaN(d.getTime())) ? d : null; };

            // Everyone who can receive a DEPOSIT request: primary client plus any
            // additional agents on the booking, deduped by email. send-deposit mints
            // ONE shared link — whoever pays first settles the single balance.
            const depAgents = [
              { name: booking.clientName || "", email: String(booking.clientEmail || "").toLowerCase().trim() },
              ...(booking.additionalClients || []).map((a) => ({ name: a?.name || "", email: String(a?.email || "").toLowerCase().trim() })),
            ].filter((a) => a.email);
            const seenDep = new Set();
            const uniqAgents = depAgents.filter((a) => (seenDep.has(a.email) ? false : seenDep.add(a.email)));

            // Respect the tenant's deposit rule (never a hardcoded 50%).
            const depositConfigured = !booking.depositPaid
              && catalog?.bookingConfig?.deposit?.type !== "none"
              && catalog?.bookingConfig?.deposit?.type !== "full"
              && Number(booking.depositAmount) > 0;
            const nothingCollected = !booking.depositPaid && !booking.balancePaid && !booking.paidInFull;

            // One mutually-exclusive set of amount options, from authoritative state.
            const kinds = [];
            if (balanceDue) {
              if (nothingCollected && depositConfigured) kinds.push({ key: "deposit", label: "Deposit", amount: Number(booking.depositAmount) || 0 });
              if (nothingCollected)                      kinds.push({ key: "full", label: "Full payment", amount: accurateBalance });
              if (!nothingCollected)                     kinds.push({ key: "balance", label: "Remaining balance", amount: accurateBalance });
            }
            const effKind = kinds.find((k) => k.key === payKind) ? payKind : (kinds[0]?.key || null);
            const sel = kinds.find((k) => k.key === effKind) || null;
            const amount = sel ? sel.amount : 0;
            const validAmount = amount >= 0.5;
            const isDeposit = effKind === "deposit";

            // Deposit → agent recipient list; balance/full/invoice → primary client only
            // (send-invoice emails booking.clientEmail). Recipients differ by amount,
            // so the recipient control is explicit.
            const primaryClient = [{ name: booking.clientName || "", email: String(booking.clientEmail || "").trim() }].filter((a) => a.email);
            const depRecipients = isDeposit
              ? (uniqAgents.length > 1 && depositRecipient !== "all" ? uniqAgents.filter((a) => a.email === depositRecipient) : uniqAgents)
              : primaryClient;
            const whoLabel = isDeposit
              ? (uniqAgents.length > 1 && depositRecipient === "all" ? `all agents (${uniqAgents.length})` : (depRecipients[0]?.name || depRecipients[0]?.email || booking.clientEmail))
              : (booking.clientName || booking.clientEmail);

            const payStatus = (booking.paidInFull || booking.balancePaid)
              ? { t: "Paid in full", c: "#087F5B", bg: "#E8F8EF" }
              : (booking.depositPaid || amountCollected > 0)
                ? { t: "Partially paid", c: "#A45B0A", bg: "#FFF4DF" }
                : { t: "Awaiting payment", c: "#A45B0A", bg: "#FFF4DF" };

            // Review-modal target, resolved for whichever request is under review.
            const rvDeposit    = reviewMode === "deposit";
            const rvRecipients = rvDeposit ? depRecipients : primaryClient;
            const rvAmount     = reviewMode === "deposit" ? (Number(booking.depositAmount) || 0) : accurateBalance;
            const rvTypeLabel  = reviewMode === "deposit" ? "deposit"
              : reviewMode === "full" ? "full payment"
              : reviewMode === "balance" ? "remaining balance"
              : "invoice";
            const rvCd = rvDeposit ? parseD(booking.emailCooldowns?.deposit) : parseD(booking.emailCooldowns?.invoice);
            const rvRecentlySent = !!rvCd && (Date.now() - rvCd.getTime() < 4 * 3600 * 1000);
            const rvSending = rvDeposit ? sendingDeposit : sendingInvoice;
            const rvIsInvoice = reviewMode === "invoice";

            // Nothing sends until THIS runs (modal confirm only). Latched against
            // duplicate clicks; the secure link is minted server-side and emailed —
            // never shown here.
            async function confirmSend() {
              const token = await auth.currentUser?.getIdToken(true);
              if (rvDeposit) {
                if (sendingDeposit) return;
                setSendingDeposit(true); setDepositLinkMsg(""); setDepositUrl("");
                try {
                  const res = await fetch(`/api/dashboard/bookings/${id}/send-deposit`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify(depositRecipient === "all" ? {} : { agentEmail: depositRecipient }),
                  });
                  const d = await res.json().catch(() => ({}));
                  if (res.ok && d.url) {
                    const list = d.recipients || [];
                    setDepositLinkMsg(d.emailSent ? (list.length > 1 ? `Deposit request sent to ${d.sentCount} agents` : `Deposit request sent to ${list[0] || booking.clientEmail}`) : "Secure payment link generated and stored in activity");
                    setReviewMode(null); loadActivity();
                  } else setDepositLinkMsg(d.error || "Failed to send.");
                } catch { setDepositLinkMsg("Failed to send."); } finally { setSendingDeposit(false); }
              } else {
                if (sendingInvoice) return;
                setSendingInvoice(true); setInvoiceMsg("");
                try {
                  const res = await fetch(`/api/dashboard/bookings/${id}/send-invoice`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ payFull: reviewMode === "full" }),
                  });
                  const d = await res.json().catch(() => ({}));
                  if (res.ok) { setInvoiceMsg(`Invoice sent to ${booking.clientEmail}`); setReviewMode(null); loadActivity(); }
                  else if (res.status === 429) setInvoiceMsg("An invoice was emailed in the last 4 hours — please wait before resending.");
                  else setInvoiceMsg(d.error || "Failed to send.");
                } catch { setInvoiceMsg("Failed to send."); } finally { setSendingInvoice(false); }
              }
            }

            const money = (n) => formatCurrency(n, currency, locale);

            return (
              <>
              {/* Scoped styles — every selector prefixed with .pay-v2 so the
                  horizontal/full-width layout never leaks into other tabs. */}
              <style dangerouslySetInnerHTML={{ __html: `
.pay-v2{display:grid;gap:15px;width:100%;min-width:0}
.pay-v2 *{box-sizing:border-box}
.pay-v2 .pv-card{background:#fff;border:1px solid #E3E8EE;border-radius:14px;overflow:hidden;min-width:0}
.pay-v2 .pv-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 20px;border-bottom:1px solid #edf0f3}
.pay-v2 .pv-head h3{font-size:15px;font-weight:650;color:#101828;margin:0}
.pay-v2 .pv-chip{font-size:11px;font-weight:600;padding:4px 11px;border-radius:999px;white-space:nowrap}
.pay-v2 .pv-figures{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
.pay-v2 .pv-fig{padding:16px 20px;min-width:0;display:flex;flex-direction:column;gap:5px}
.pay-v2 .pv-fig+.pv-fig{border-left:1px solid #E3E8EE}
.pay-v2 .pv-label{font-size:13px;color:#536276;font-weight:500;line-height:1.2}
.pay-v2 .pv-val{font-size:19px;font-weight:650;letter-spacing:-.4px;line-height:1.2;color:#0F172A;font-variant-numeric:tabular-nums;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pay-v2 .pv-collect{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;background:#f8fafd;border-top:1px solid #e7edf3;border-bottom:1px solid #e7edf3;padding:16px 20px}
.pay-v2 .pv-choices{border:0;margin:0;padding:0;min-width:0;flex:1 1 415px;display:flex;gap:10px;flex-wrap:wrap}
.pay-v2 .pv-choices legend{padding:0;margin-bottom:8px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b;width:100%}
.pay-v2 .pv-option{display:flex;align-items:center;gap:8px;flex:1 1 185px;background:#fff;border:1px solid #d4dde8;border-radius:11px;min-height:46px;padding:10px 13px;color:#13233b;cursor:pointer}
.pay-v2 .pv-option input{margin:0;accent-color:#217dbd;width:16px;height:16px}
.pay-v2 .pv-option b{margin-left:auto;font-weight:600}
.pay-v2 .pv-option.sel{background:#eef7ff;border-color:#2985c9;box-shadow:inset 0 0 0 .5px #2985c9;color:#115b91}
.pay-v2 .pv-target{flex:1 1 190px;min-width:0;display:flex;flex-direction:column}
.pay-v2 .pv-target>span{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b;margin-bottom:8px}
.pay-v2 .pv-target select,.pay-v2 .pv-target .pv-fixed{display:block;width:100%;height:46px;border:1px solid #d9e2eb;color:#152b40;border-radius:10px;padding:0 12px;background:#fff;font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pay-v2 .pv-target .pv-fixed{background:#f4f7fa;display:flex;align-items:center}
.pay-v2 .pv-send{flex:0 0 auto;min-height:46px;height:auto;white-space:normal;overflow-wrap:anywhere;max-width:100%}
.pay-v2 .pv-foot{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:13px 20px;color:#516579;font-size:12px}
.pay-v2 .pv-foot .pv-actions{margin-left:auto;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.pay-v2 .pv-link{font-size:13px;font-weight:600;color:#287db8;cursor:pointer}
.pay-v2 .pv-link:hover{text-decoration:underline}
.pay-v2 .pv-link:disabled{opacity:.5;cursor:default;text-decoration:none}
.pay-v2 .pv-agree{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:14px 20px;min-height:64px}
.pay-v2 .pv-agree .pv-ag-main{min-width:0}
.pay-v2 .pv-agree h3{font-size:14px;font-weight:700;color:#0F172A;margin:0}
.pay-v2 .pv-agree .pv-actions{margin-left:auto;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.pay-v2 .pv-btn{font-size:13px;font-weight:500;padding:9px 16px;border-radius:10px;border:1px solid #d9e2eb;color:#176caa;background:#fff;cursor:pointer;white-space:nowrap}
.pay-v2 .pv-btn:hover{background:#f6f9fc}
.pay-v2 .pv-tablewrap{overflow-x:auto}
.pay-v2 table.pv-table{width:100%;border-collapse:collapse;min-width:620px}
.pay-v2 .pv-table th,.pay-v2 .pv-table td{padding:11px 20px;text-align:left;border-bottom:1px solid #edf0f3;font-size:13px;vertical-align:middle}
.pay-v2 .pv-table th{font-size:12px;color:#344054;font-weight:650;background:#f6f8fb;text-transform:none;letter-spacing:0}
.pay-v2 .pv-table tr:last-child td{border-bottom:0}
.pay-v2 .pv-table td.pv-amt,.pay-v2 .pv-table th.pv-amt{text-align:right;font-variant-numeric:tabular-nums}
.pay-v2 details.pv-card>summary{list-style:none;cursor:pointer;padding:13px 20px;font-size:14px;font-weight:700;color:#0F172A;display:flex;align-items:center;gap:8px}
.pay-v2 details.pv-card>summary::-webkit-details-marker{display:none}
.pay-v2 details.pv-card[open]>summary{border-bottom:1px solid #edf0f3}
.pay-v2 .pv-manual{padding:14px 20px;border-top:1px solid #edf0f3}
@media(max-width:960px){
  .pay-v2 .pv-figures{grid-template-columns:1fr 1fr}
  .pay-v2 .pv-fig{font-size:18px}
  .pay-v2 .pv-fig:nth-child(3){border-left:0}
  .pay-v2 .pv-fig:nth-child(n+3){border-top:1px solid #E3E8EE}
  .pay-v2 .pv-val{font-size:18px}
}
@media(max-width:1150px){.pay-v2 .pv-choices{flex-basis:100%}.pay-v2 .pv-send{flex:1 1 auto}}
@media(max-width:620px){
  .pay-v2 .pv-target,.pay-v2 .pv-option,.pay-v2 .pv-send{flex-basis:100%}
  .pay-v2 .pv-head,.pay-v2 .pv-fig,.pay-v2 .pv-collect,.pay-v2 .pv-foot,.pay-v2 .pv-agree,.pay-v2 .pv-table th,.pay-v2 .pv-table td,.pay-v2 details.pv-card>summary{padding-left:14px;padding-right:14px}
}
` }} />

              {/* Payment summary + collection — ONE card, three horizontal rows */}
              {canViewRevenue && (
                <div className="pv-card">
                  {/* Row 1 — title + status chip */}
                  <div className="pv-head">
                    <h3>Payment summary</h3>
                    <div className="flex items-center gap-2">
                      {booking.source === "phone" && <span className="pv-chip" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCD34D" }}>Manual / phone</span>}
                      <span className="pv-chip" style={{ background: payStatus.bg, color: payStatus.c }}>{payStatus.t}</span>
                    </div>
                  </div>

                  {/* Row 2 — four evenly distributed figure columns */}
                  <div className="pv-figures">
                    <div className="pv-fig">
                      <span className="pv-label">Order total</span>
                      <span className="pv-val">{money(bookingTotal)}</span>
                      {promoDiscount > 0 && <span className="pv-label" style={{ color: "#087F5B" }}>−{money(promoDiscount)} discount</span>}
                    </div>
                    <div className="pv-fig">
                      <span className="pv-label">Collected</span>
                      <span className="pv-val" style={{ color: amountCollected > 0 ? "#087F5B" : "#0F172A" }}>{money(amountCollected)}</span>
                      {booking.tipAmount > 0 && <span className="pv-label" style={{ color: "#087F5B" }}>incl. +{money(booking.tipAmount)} tip</span>}
                    </div>
                    <div className="pv-fig">
                      <span className="pv-label">Balance due</span>
                      <span className="pv-val" style={{ color: (booking.paidInFull || booking.balancePaid) ? "#087F5B" : (accurateBalance > 0 ? "#A45B0A" : "#0F172A") }}>{(booking.paidInFull || booking.balancePaid) ? "Paid" : money(accurateBalance)}</span>
                    </div>
                    <div className="pv-fig">
                      <span className="pv-label">Deposit{depositConfigured && catalog?.bookingConfig?.depositPercent ? ` (${catalog.bookingConfig.depositPercent}%)` : ""}</span>
                      {depositConfigured ? (
                        <span className="pv-val">
                          {money(Number(booking.depositAmount) || 0)}
                          <span className="pv-chip" style={booking.depositPaid ? { background: "#E8F8EF", color: "#087F5B" } : { background: "#FFF4DF", color: "#A45B0A" }}>{booking.depositPaid ? "paid" : "unpaid"}</span>
                        </span>
                      ) : (
                        <span className="pv-val" style={{ color: "#9CA3AF", fontSize: 15, fontWeight: 500 }}>Not required</span>
                      )}
                    </div>
                  </div>

                  {balanceMismatch && (
                    <div className="flex items-center justify-between gap-2 flex-wrap text-[12px] px-5 py-2.5 border-b border-[#edf0f3]">
                      <span className="text-amber-700">Stored balance ({money(storedBalance)}) differs from the real balance.</span>
                      <button onClick={recalcBalance} disabled={saving} className="text-[#287db8] font-medium hover:underline disabled:opacity-50">Resync</button>
                    </div>
                  )}

                  {/* Row 3 — collect: one radio group + one recipient + one send button, one row */}
                  {!balanceDue ? (
                    <div className="pv-collect" style={{ alignItems: "center" }}>
                      <p className="text-sm text-emerald-600 font-medium m-0">✓ Payment complete</p>
                    </div>
                  ) : kinds.length === 0 ? (
                    <div className="pv-collect" style={{ alignItems: "center" }}>
                      <p className="text-sm text-gray-500 m-0">No balance to collect.</p>
                    </div>
                  ) : (
                    <div className="pv-collect">
                      <fieldset className="pv-choices">
                        <legend>Request amount</legend>
                        {kinds.map((k) => (
                          <label key={k.key} className={`pv-option${effKind === k.key ? " sel" : ""}`}>
                            <input type="radio" name="payReqType" value={k.key} checked={effKind === k.key} onChange={() => setPayKind(k.key)} />
                            <span>{k.label}</span>
                            <b>{money(k.amount)}</b>
                          </label>
                        ))}
                      </fieldset>

                      <label className="pv-target">
                        <span>Send to</span>
                        {isDeposit && uniqAgents.length > 1 ? (
                          <select value={depositRecipient} onChange={(e) => setDepositRecipient(e.target.value)} disabled={sendingDeposit}>
                            <option value="all">All agents ({uniqAgents.length})</option>
                            {uniqAgents.map((a) => (
                              <option key={a.email} value={a.email}>{a.name ? `${a.name} — ${a.email}` : a.email}</option>
                            ))}
                          </select>
                        ) : (
                          <div className="pv-fixed" title={isDeposit ? (uniqAgents[0]?.email || booking.clientEmail) : booking.clientEmail}>
                            {isDeposit
                              ? (uniqAgents[0]?.name ? `${uniqAgents[0].name} — ${uniqAgents[0].email}` : (uniqAgents[0]?.email || booking.clientEmail))
                              : (booking.clientName ? `${booking.clientName} — ${booking.clientEmail}` : booking.clientEmail)}
                          </div>
                        )}
                      </label>

                      <button
                        disabled={!validAmount || sendingDeposit || sendingInvoice || depRecipients.length === 0}
                        onClick={() => setReviewMode(effKind)}
                        className="btn-primary text-sm px-4 pv-send disabled:opacity-50">
                        {`Send ${money(amount)} request to ${whoLabel}`}
                      </button>
                    </div>
                  )}

                  {/* Row 4 — footer: last-request text left, secondary actions right */}
                  <div className="pv-foot">
                    <span>
                      {(() => {
                        const cd = isDeposit ? parseD(booking.emailCooldowns?.deposit) : parseD(booking.emailCooldowns?.invoice);
                        if (depositLinkMsg || invoiceMsg) return <span className="text-green-600">{depositLinkMsg || invoiceMsg}</span>;
                        if (balanceDue && cd && (Date.now() - cd.getTime() < 4 * 3600 * 1000))
                          return <span className="text-amber-700">A {isDeposit ? "deposit" : "payment"} request was emailed recently — a resend reuses the same request.</span>;
                        return <span className="text-gray-400">A secure payment link is emailed on confirm — never shown here.</span>;
                      })()}
                    </span>
                    <div className="pv-actions">
                      <button onClick={() => { setInvoiceMsg(""); setReviewMode("invoice"); }} disabled={!booking.clientEmail} className="pv-link">Email invoice</button>
                      {balanceDue && (
                        <button onClick={() => { setRecordOpenV2((v) => !v); setManualMode(null); setManualAmount(""); }} className="pv-link">Record payment</button>
                      )}
                    </div>
                  </div>

                  {/* Manual external-payment recording (funds already received) */}
                  {balanceDue && recordOpenV2 && (
                    <div className="pv-manual">
                      {!manualMode ? (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10.5px] font-bold text-gray-400 uppercase tracking-wide flex-1">Record a payment already received</span>
                          {!booking.depositPaid && depositConfigured && (
                            <button onClick={() => { setManualMode("deposit"); setManualAmount(String(booking.depositAmount ?? "")); }} disabled={saving}
                              className="text-xs py-1.5 px-3 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50">
                              Record deposit
                            </button>
                          )}
                          {!booking.paidInFull && !booking.balancePaid && (
                            <button onClick={() => { setManualMode("full"); setManualAmount(String(booking.totalPrice ?? "")); }} disabled={saving}
                              className="text-xs py-1.5 px-3 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50">
                              Record full payment
                            </button>
                          )}
                        </div>
                      ) : (
                        <div>
                          <p className="text-[10.5px] font-bold text-gray-400 uppercase tracking-wide mb-1.5">
                            {manualMode === "deposit" ? "Deposit amount received" : "Total amount received"}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <div className="relative flex-1 min-w-[110px]">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">{currency === "USD" ? "$" : ""}</span>
                              <input type="number" min="0" step="0.01" value={manualAmount}
                                onChange={(e) => setManualAmount(e.target.value)} autoFocus
                                className="input-field text-sm w-full pl-6" placeholder="0.00" />
                            </div>
                            <select value={manualMethod} onChange={(e) => setManualMethod(e.target.value)}
                              className="input-field text-sm" style={{ width: "auto", minWidth: 100 }}>
                              <option value="card">Card</option>
                              <option value="check">Check</option>
                              <option value="cash">Cash</option>
                              <option value="other">Other</option>
                            </select>
                            {manualMethod === "other" && (
                              <input type="text" value={manualMethodOther} onChange={(e) => setManualMethodOther(e.target.value)}
                                placeholder="Method (e.g. Venmo)" className="input-field text-sm flex-1 min-w-[110px]" />
                            )}
                            <button disabled={saving} onClick={async () => {
                              const amt = Math.max(0, Number(manualAmount) || 0);
                              const method = manualMethod === "other" ? (manualMethodOther.trim() || "other") : manualMethod;
                              const note = manualNote.trim() || null;
                              if (manualMode === "deposit") {
                                await patchBooking({ depositPaid: true, depositAmount: amt, remainingBalance: Math.max(0, (booking.totalPrice || 0) - amt), offlinePaymentAmount: amt, offlinePaymentMethod: method, offlinePaymentNote: note });
                              } else {
                                await patchBooking({ depositPaid: true, balancePaid: true, paidInFull: true, remainingBalance: 0, offlinePaymentAmount: amt, offlinePaymentMethod: method, offlinePaymentNote: note });
                              }
                              setManualMode(null); setManualAmount(""); setManualMethodOther(""); setManualNote(""); setRecordOpenV2(false); loadActivity();
                            }} className="text-xs py-2 px-3 rounded-lg bg-[#287db8] text-white font-semibold hover:bg-[#21699b] transition-colors disabled:opacity-50 whitespace-nowrap">
                              {saving ? "Saving…" : "Save"}
                            </button>
                            <button onClick={() => { setManualMode(null); setManualAmount(""); setManualMethodOther(""); setManualNote(""); }}
                              className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
                          </div>
                          <input type="text" value={manualNote} onChange={(e) => setManualNote(e.target.value)}
                            placeholder="Note (optional) — e.g. check #1234, paid at shoot"
                            className="input-field text-sm w-full mt-2" />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Service agreement — compact horizontal card; preview THEN send */}
              {agreementConfigured && !booking.contractSigned && booking.clientEmail && (
                <div className="pv-card">
                  <div className="pv-agree">
                    <div className="pv-ag-main">
                      <h3>Service agreement</h3>
                      {booking.agreementSentAt && (
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          Sent {new Date(booking.agreementSentAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
                          {booking.agreementRemindedAt ? ` · Reminded ${new Date(booking.agreementRemindedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}` : ""}
                        </p>
                      )}
                    </div>
                    <span className="pv-chip" style={booking.agreementSentAt ? { background: "#E7F1FA", color: "#226a9e" } : { background: "#EDF2F7", color: "#536175" }}>{booking.agreementSentAt ? "Awaiting signature" : "Not sent"}</span>
                    <div className="pv-actions">
                      {agreementMsg && !agreementPreview && <span className="text-xs text-green-600 break-words">{agreementMsg}</span>}
                      <button onClick={openAgreementPreview} className="pv-btn">Preview agreement</button>
                    </div>
                  </div>
                </div>
              )}

              {/* Signed agreement (legal copy) */}
              {booking.contractSigned && (
                <div className="bg-white border border-gray-200 rounded-[14px] overflow-hidden">
                  <div className="px-[17px] py-3 border-b border-gray-100"><span className="text-[13px] font-bold text-[#0F172A]">Signed agreement</span></div>
                  <div className="px-[17px] py-3.5">
                    <div className="flex items-center gap-2 mb-2.5">
                      <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-green-600 flex-shrink-0"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#0F172A]">
                          {booking.contractAcceptanceMethod === "checkbox" ? "Agreed to" : "Signed by"} {booking.contractSignerName || booking.clientName}
                        </p>
                        {booking.contractSignedAt && (
                          <p className="text-[11px] text-gray-400">{new Date(booking.contractSignedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</p>
                        )}
                        <div className="mt-1 space-y-0.5">
                          {booking.contractAgreementVersion && (
                            <p className="text-[11px] text-gray-400">Version {booking.contractAgreementVersion}</p>
                          )}
                          {booking.contractSignerIp && (
                            <p className="text-[11px] text-gray-400">IP {booking.contractSignerIp}</p>
                          )}
                          {booking.contractUserAgent && (
                            <p className="text-[11px] text-gray-400 truncate" title={booking.contractUserAgent}>{booking.contractUserAgent}</p>
                          )}
                        </div>
                      </div>
                    </div>
                    <button onClick={downloadAgreement}
                      className="w-full text-sm py-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors flex items-center justify-center gap-1.5">
                      <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-8-3l-4-4m4 4l4-4m-4 4V4" /></svg>
                      Download signed copy
                    </button>
                  </div>
                </div>
              )}

              {/* Payment activity — full-width compact table; requests never shown as money received */}
              {canViewRevenue && (
                <div className="pv-card">
                  <div className="pv-head">
                    <h3>Payment activity</h3>
                    <button onClick={() => setTab("activity")} className="text-[12px] text-[#287db8] hover:underline">All activity</button>
                  </div>
                  {(() => {
                    const payTypes = ["deposit_link", "invoice_sent", "reminder_sent", "payment", "refund", "payment_failed", "manual"];
                    const labelFor = { deposit_link: "Deposit request", invoice_sent: "Invoice emailed", reminder_sent: "Payment reminder", payment: "Payment received", refund: "Refund issued", payment_failed: "Payment failed", manual: "Manual payment recorded" };
                    const isRequest = (t) => t === "deposit_link" || t === "invoice_sent" || t === "reminder_sent";
                    const statusFor = (t) => isRequest(t) ? { t: "Requested", c: "#536276", bg: "#EDF2F7" }
                      : t === "payment" || t === "manual" ? { t: "Received", c: "#087F5B", bg: "#E8F8EF" }
                      : t === "refund" ? { t: "Refunded", c: "#b82e43", bg: "#FCE9EC" }
                      : t === "payment_failed" ? { t: "Failed", c: "#b82e43", bg: "#FCE9EC" }
                      : { t: "—", c: "#536276", bg: "#EDF2F7" };
                    const rows = (activityLog || []).filter((ev) => payTypes.includes(ev.type));
                    if (activityLoading) return (
                      <div className="px-5 py-6 flex justify-center"><div className="w-4 h-4 border-2 border-[#287db8]/30 border-t-[#287db8] rounded-full animate-spin" /></div>
                    );
                    if (rows.length === 0) return <div className="px-5 py-5 text-[13px] text-gray-400 text-center">No payments or requests yet.</div>;
                    return (
                      <div className="pv-tablewrap">
                        <table className="pv-table">
                          <thead>
                            <tr>
                              <th>Date</th><th>Activity</th><th>Recipient</th><th className="pv-amt">Amount</th><th>Status</th><th>Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((ev) => {
                              const rawWhen = ev.timestamp || ev.changedAt;
                              const whenDate = rawWhen?.toDate?.() ?? (rawWhen?._seconds ? new Date(rawWhen._seconds * 1000) : new Date(rawWhen));
                              const when = rawWhen && !isNaN(whenDate?.getTime())
                                ? whenDate.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
                                : null;
                              const amt = ev.amount != null ? Number(ev.amount) : (ev.grossCents != null ? ev.grossCents / 100 : null);
                              const st = statusFor(ev.type);
                              return (
                                <tr key={ev.id || `${ev.type}-${when}`}>
                                  <td className="text-gray-500 whitespace-nowrap">{when || "—"}</td>
                                  <td className="font-medium text-[#0F172A]">
                                    {labelFor[ev.type] || ev.title || ev.type}
                                    {isRequest(ev.type) && <span className="block text-[11px] text-gray-400 font-normal">Request only — not a received payment.</span>}
                                  </td>
                                  <td className="text-gray-500 break-words">{ev.recipient ? `${isRequest(ev.type) ? "To " : ""}${ev.recipient}${ev.channel ? ` · ${ev.channel}` : ""}` : "—"}</td>
                                  <td className="pv-amt font-semibold text-[#0F172A]">{amt != null ? money(amt) : "—"}</td>
                                  <td><span className="pv-chip" style={{ background: st.bg, color: st.c }}>{st.t}</span></td>
                                  <td>
                                    {ev.link ? (
                                      <button onClick={() => { navigator.clipboard?.writeText(ev.link); toast("Payment link copied."); }}
                                        className="inline-flex items-center gap-1 text-[12px] font-medium text-[#287db8] hover:underline whitespace-nowrap">
                                        <svg width="11" height="11" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>
                                        Copy link
                                      </button>
                                    ) : <span className="text-gray-300">—</span>}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Booking record + itemized services — expandable disclosure */}
              <details className="bg-white border border-gray-200 rounded-[14px] overflow-hidden">
                <summary className="px-[17px] py-3 cursor-pointer text-[13px] font-bold text-[#0F172A] flex items-center gap-2 select-none">
                  Booking &amp; services
                  <span className="text-[11px] font-normal text-gray-400">booking record + itemized services</span>
                </summary>
                <div className="border-t border-gray-100">
                  <div className="px-[17px]" style={{ paddingTop: 2, paddingBottom: 4 }}>
                    {[
                      { k: "Client",       v: booking.clientName },
                      { k: "Email",        v: booking.clientEmail, link: `mailto:${booking.clientEmail}` },
                      { k: "Phone",        v: booking.clientPhone },
                      { k: "Property",     v: booking.fullAddress || booking.address },
                      { k: "Shoot date",   v: booking.shootDate ? `${new Date(booking.shootDate + "T12:00:00").toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}${booking.shootTime ? ` · ${valToLabel(booking.shootTime)}` : ""}` : null },
                      { k: "Photographer", v: booking.photographerName },
                      { k: "Source",       v: booking.source, muted: true },
                    ].filter((r) => r.v).map((row) => (
                      <div key={row.k} className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-0.5 sm:gap-4 py-2.5 border-b last:border-b-0" style={{ borderColor: "#F4F0E3", fontSize: 13 }}>
                        <span className="flex-shrink-0" style={{ color: "#6B7280" }}>{row.k}</span>
                        {row.link
                          ? <a href={row.link} className="text-left sm:text-right break-words [overflow-wrap:anywhere] min-w-0" style={{ color: "#287db8", fontWeight: 600 }}>{row.v}</a>
                          : <span className="text-left sm:text-right break-words [overflow-wrap:anywhere] min-w-0" style={{ fontWeight: row.muted ? 400 : 600, color: row.muted ? "#9CA3AF" : "#0F172A" }}>{row.v}</span>}
                      </div>
                    ))}
                    {booking.notes && (
                      <div className="pt-2.5 pb-1">
                        <p className="text-xs text-gray-400 mb-1">Notes</p>
                        <p className="text-gray-600 italic text-sm">"{booking.notes}"</p>
                      </div>
                    )}
                  </div>

                  {(booking.packageId || booking.serviceIds?.length > 0 || booking.customLineItems?.length > 0) && (
                    <div className="px-[17px] py-3 border-t border-gray-100">
                      <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">Services ordered</p>
                      {(() => {
                        const allItems = [
                          ...(catalog?.packages || []),
                          ...(catalog?.services  || []),
                          ...(catalog?.addons    || []),
                        ];
                        const nameOf = (svcId) => productNames[svcId] || allItems.find((x) => x.id === svcId)?.name || "Removed product";
                        const pkgIds2 = booking.packageIds?.length > 0 ? booking.packageIds : (booking.packageId ? [booking.packageId] : []);
                        return (
                          <div className="space-y-2 text-sm">
                            {pkgIds2.map((pid) => (
                              <div key={pid} className="flex items-center gap-2">
                                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">Package</span>
                                <span className="font-medium text-[#0F172A]">{nameOf(pid)}</span>
                              </div>
                            ))}
                            {booking.serviceIds?.map((s) => (
                              <div key={s} className="flex items-center gap-2">
                                <span className="text-xs px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 font-medium">Service</span>
                                <span className="text-[#0F172A]">{nameOf(s)}</span>
                              </div>
                            ))}
                            {booking.addonIds?.map((a) => (
                              <div key={a} className="flex items-center gap-2">
                                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-medium">Add-on</span>
                                <span className="text-[#0F172A]">{nameOf(a)}</span>
                              </div>
                            ))}
                            {booking.customLineItems?.map((l, i) => (
                              <div key={i} className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">Custom</span>
                                  <span className="text-[#0F172A]">{l.label}</span>
                                </div>
                                {canViewRevenue && <span className="text-sm font-medium text-[#287db8]">${l.price}</span>}
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Authorized booking actions — Hide booking (owner/admin) */}
                  {(userRole === "owner" || userRole === "admin") && (
                    <div className="px-[17px] py-3 border-t border-gray-100">
                      <button disabled={hiding} onClick={async () => { setHiding(true); await patchBooking({ hidden: !booking.hidden }); setHiding(false); }}
                        className="text-sm px-4 py-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50 transition-colors">
                        {hiding ? "Saving…" : booking.hidden ? "Unhide booking" : "Hide booking"}
                      </button>
                      {booking.hidden && <p className="text-xs text-amber-600 mt-2">Hidden from main dashboard view.</p>}
                    </div>
                  )}
                </div>
              </details>

              {/* Review-only payment modal — the single confirmation gate before any send */}
              {reviewMode && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(23,36,51,0.4)" }} onClick={() => { if (!rvSending) setReviewMode(null); }}>
                  <div className="bg-white rounded-[12px] w-full max-w-[500px] max-h-[90vh] overflow-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-[18px] py-4 border-b border-gray-100">
                      <h3 className="text-[15px] font-semibold text-[#182333]">{rvIsInvoice ? "Review invoice email" : "Review payment request"}</h3>
                      <button onClick={() => { if (!rvSending) setReviewMode(null); }} className="text-gray-400 hover:text-gray-600 text-lg leading-none">✕</button>
                    </div>
                    <div className="px-[18px] py-4 space-y-3 text-[13px]">
                      <p><span className="text-gray-500">To</span> · {rvRecipients.map((r) => r.name ? `${r.name} <${r.email}>` : r.email).join(", ") || booking.clientEmail}</p>
                      {rvRecipients.length > 1 && <p className="text-[12px] text-gray-500">This is one shared balance for the booking — only one payment is needed.</p>}
                      {rvRecentlySent && (
                        <div className="rounded-lg px-3 py-2 text-[12px]" style={{ background: "#FFF6E4", color: "#8a5a00" }}>
                          A {rvTypeLabel} request was already emailed in the last 4 hours. Confirming resends the same request — it does not create a new charge.
                        </div>
                      )}
                      <div className="rounded-[12px] border border-gray-200 p-4 leading-relaxed">
                        <p className="text-[11px] text-gray-400 uppercase tracking-wide">Outgoing email</p>
                        <p className="font-semibold text-[#182333] mt-1">Payment request for {booking.fullAddress || booking.address || "your booking"}</p>
                        {rvIsInvoice && (booking.paidInFull || booking.balancePaid)
                          ? <p className="mt-2">A paid invoice / receipt will be emailed for this booking.</p>
                          : <p className="mt-2">Please use the secure payment link to pay the {rvTypeLabel} of <b>{money(rvAmount)}</b>.</p>}
                        <p className="mt-2 text-[12px] text-gray-500">The secure payment link is generated by KyoriaOS when you confirm and emailed directly to the recipient — it is never displayed here.</p>
                      </div>
                      {(rvDeposit ? depositLinkMsg : invoiceMsg) && <p className="text-[12px] text-red-600 break-words">{rvDeposit ? depositLinkMsg : invoiceMsg}</p>}
                    </div>
                    <div className="px-[18px] py-3 flex justify-end gap-2 border-t border-gray-100">
                      <button onClick={() => { if (!rvSending) setReviewMode(null); }} disabled={rvSending} className="text-sm py-2 px-4 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
                      <button onClick={confirmSend} disabled={rvSending || (!rvIsInvoice && rvAmount < 0.5)} className="btn-primary text-sm py-2 px-4 disabled:opacity-50">
                        {rvSending ? "Sending…" : rvIsInvoice ? "Email invoice" : `${rvRecentlySent ? "Resend" : "Send"} ${money(rvAmount)} request`}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Agreement preview — the real tenant document; send for signature from here only */}
              {agreementPreview && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(23,36,51,0.4)" }} onClick={() => { if (!agreementSending) setAgreementPreview(false); }}>
                  <div className="bg-white rounded-[12px] w-full max-w-[620px] max-h-[92vh] overflow-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-[18px] py-4 border-b border-gray-100">
                      <h3 className="text-[15px] font-semibold text-[#182333]">Preview service agreement</h3>
                      <button onClick={() => { if (!agreementSending) setAgreementPreview(false); }} className="text-gray-400 hover:text-gray-600 text-lg leading-none">✕</button>
                    </div>
                    <div className="px-[18px] py-4 space-y-3 text-[13px]">
                      <p><span className="text-gray-500">Signer</span> · <b>{booking.clientName || "Client"}</b>{booking.clientEmail ? ` <${booking.clientEmail}>` : ""}</p>
                      {agreementVersion && <p className="text-[12px] text-gray-500">Agreement version {agreementVersion}</p>}
                      <div className="rounded-[12px] border border-gray-200 p-4 whitespace-pre-wrap leading-relaxed text-[13px]" style={{ color: "#1a1a1a", maxHeight: 380, overflow: "auto" }}>
                        {booking.contractText || agreementText}
                      </div>
                      {agreementMsg && <p className="text-[12px] text-green-600 break-words">{agreementMsg}</p>}
                    </div>
                    <div className="px-[18px] py-3 flex justify-end gap-2 border-t border-gray-100 flex-wrap sticky bottom-0 bg-white">
                      <button onClick={() => { if (!agreementSending) setAgreementPreview(false); }} disabled={agreementSending} className="text-sm py-2 px-4 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
                      {booking.agreementSentAt && (
                        <button onClick={async () => { await sendAgreement("remind"); setAgreementPreview(false); }} disabled={agreementSending}
                          className="text-sm py-2 px-4 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50">Send reminder</button>
                      )}
                      <button onClick={async () => { await sendAgreement(booking.agreementSentAt ? "resend" : "send"); setAgreementPreview(false); }}
                        disabled={agreementSending || !(booking.contractText || agreementText)}
                        className="btn-primary text-sm py-2 px-4 disabled:opacity-50">
                        {agreementSending ? "Sending…" : booking.agreementSentAt ? "Resend for signature" : "Send for signature"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
              </>
            );
          })()}
          </div>
        )}

        {/* ── GALLERY TAB ──────────────────────────────────────────────────── */}
        {tab === "gallery" && (
          <div className="gal-v2 w-full min-w-0 space-y-4">
            <style dangerouslySetInnerHTML={{ __html: `
.gal-v2 .gb-bar{display:flex;flex-wrap:wrap;align-items:center;gap:14px 20px;padding:14px 18px}
.gal-v2 .gb-counts{display:flex;flex-wrap:wrap;gap:8px;min-width:0;flex:1 1 auto}
.gal-v2 .gb-count{display:inline-flex;align-items:baseline;gap:5px;background:#f4f7fa;border:1px solid #e7edf3;border-radius:999px;padding:4px 11px;font-size:12px;color:#536276;white-space:nowrap}
.gal-v2 .gb-count b{font-size:13px;font-weight:700;color:#0F172A;font-variant-numeric:tabular-nums}
.gal-v2 .gb-actions{display:flex;gap:8px;flex-shrink:0}
.gal-v2 .gal-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(148px,100%),1fr));gap:10px}
.gal-v2 .gal-tile{position:relative;aspect-ratio:1.23;border-radius:10px;overflow:hidden;background:#eef1f4;border:0;padding:0;cursor:pointer}
.gal-v2 .gal-tile img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .2s}
.gal-v2 .gal-tile:hover img{transform:scale(1.04)}
.gal-v2 .gal-tile:focus-visible{outline:3px solid #287db8;outline-offset:-1px}
`}} />
            {!gallery ? (
              <div className="card px-5 py-7 flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0 text-gray-400">
                  <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.6"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-600">No gallery exists for this listing yet.</p>
                  <p className="text-xs text-gray-400 mt-0.5">Create a gallery to upload photos, videos, floor plans and files.</p>
                </div>
                <button onClick={openGalleryEditor} className="btn-primary px-5 py-2 text-sm flex-shrink-0">Create Gallery</button>
              </div>
            ) : (
              <>
                {/* One compact delivery/download status + category-count bar */}
                {(() => {
                  const photoCount = (gallery.media || []).filter((m) => !m.fileType?.startsWith("video/")).length;
                  const videoCount = (gallery.media || []).filter((m) =>  m.fileType?.startsWith("video/")).length;
                  const planCount  = (gallery.floorPlans    || []).length;
                  const fileCount  = (gallery.attachedFiles || []).length;
                  return (
                    <div className="card gb-bar">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full flex-shrink-0 ${gallery.delivered ? "bg-green-500" : gallery.unlocked ? "bg-amber-400" : "bg-gray-300"}`} />
                          <p className="text-sm font-semibold text-[#0F172A]">
                            {gallery.delivered ? "Delivered to client" : gallery.unlocked ? "Ready — not yet delivered" : "Not yet delivered"}
                          </p>
                        </div>
                        <p className="text-xs text-gray-400 ml-4">{gallery.unlocked ? "Client downloads enabled" : "Downloads locked until delivery"}</p>
                      </div>
                      <div className="gb-counts">
                        <span className="gb-count"><b>{photoCount}</b> Photos</span>
                        <span className="gb-count"><b>{videoCount}</b> Videos</span>
                        <span className="gb-count"><b>{planCount}</b> Floor Plans</span>
                        <span className="gb-count"><b>{fileCount}</b> Documents</span>
                      </div>
                      <div className="gb-actions">
                        <button onClick={openGalleryEditor} className="btn-primary text-sm px-4 py-2">Upload Media</button>
                        {tenantSlug && gallery.accessToken && (
                          <a href={`/${tenantSlug}/gallery/${gallery.accessToken}`} target="_blank" rel="noopener noreferrer"
                            className="btn-outline text-sm px-4 py-2">Preview →</a>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Photos — full width, responsive, lazy-loaded, paginated, lightbox */}
                {(() => {
                  const photos = (gallery.media || []).filter((m) => !m.fileType?.startsWith("video/") && !m.hidden);
                  if (photos.length === 0) return null;
                  const items = photos.map((m) => ({ url: m.url, name: m.fileName || m.name || "" }));
                  const shown = photos.slice(0, galLimit);
                  return (
                    <div className="card p-4">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Photos ({photos.length})</p>
                        <button onClick={openGalleryEditor} className="text-xs text-[#287db8] hover:underline">Manage →</button>
                      </div>
                      <div className="gal-tiles">
                        {shown.map((m, i) => (
                          <button key={m.key || i} type="button" className="gal-tile"
                            onClick={() => setLightbox({ items, index: i })}
                            title={m.fileName || m.name || `Photo ${i + 1}`}>
                            <img src={m.url} alt={m.fileName || m.name || ""} loading="lazy" />
                          </button>
                        ))}
                      </div>
                      {photos.length > shown.length && (
                        <div className="pt-4 text-center">
                          <button onClick={() => setGalLimit((n) => n + 48)}
                            className="text-xs font-semibold px-4 py-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors">
                            Show more ({photos.length - shown.length} more)
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Inline video files */}
                {(() => {
                  const videos = (gallery.media || []).filter((m) => m.fileType?.startsWith("video/") && !m.hidden);
                  if (videos.length === 0) return null;
                  return (
                    <div className="card p-4">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Videos ({videos.length})</p>
                        <button onClick={openGalleryEditor} className="text-xs text-[#287db8] hover:underline">Manage →</button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {videos.map((m, i) => (
                          <div key={i} className="aspect-video rounded-lg overflow-hidden bg-gray-900">
                            <video src={m.url} className="w-full h-full object-cover" muted playsInline preload="metadata" />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Matterport / 3D Tour */}
                {gallery.matterportUrl && !gallery.matterportHidden && (
                  <div className="card p-4">
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">3D Tour</p>
                      <button onClick={openGalleryEditor} className="text-xs text-[#287db8] hover:underline">Edit →</button>
                    </div>
                    <a href={gallery.matterportUrl} target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border border-gray-100 hover:border-[#287db8]/30 transition-colors group">
                      <div className="w-10 h-10 rounded-lg bg-[#287db8]/10 flex items-center justify-center flex-shrink-0">
                        <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="#287db8" strokeWidth="1.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.91 11.672a.375.375 0 010 .656l-5.603 3.113a.375.375 0 01-.557-.328V8.887c0-.286.307-.466.557-.328l5.603 3.113z" />
                        </svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[#0F172A] group-hover:text-[#287db8] transition-colors">View 3D Tour</p>
                        <p className="text-xs text-gray-400 truncate">{gallery.matterportUrl}</p>
                      </div>
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#CBD5E1" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                      </svg>
                    </a>
                  </div>
                )}

                {/* Video Tour (YouTube / Vimeo URL) */}
                {gallery.videoUrl && !gallery.videoUrlHidden && (
                  <div className="card p-4">
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Video Tour</p>
                      <button onClick={openGalleryEditor} className="text-xs text-[#287db8] hover:underline">Edit →</button>
                    </div>
                    <a href={gallery.videoUrl} target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border border-gray-100 hover:border-red-200/50 transition-colors group">
                      <div className="w-10 h-10 rounded-lg bg-red-50 flex items-center justify-center flex-shrink-0">
                        <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="#ef4444" strokeWidth="1.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.069A1 1 0 0121 8.817v6.366a1 1 0 01-1.447.894L15 14M3 8a2 2 0 012-2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" />
                        </svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[#0F172A] group-hover:text-red-600 transition-colors">Watch Video Tour</p>
                        <p className="text-xs text-gray-400 truncate">{gallery.videoUrl}</p>
                      </div>
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#CBD5E1" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                      </svg>
                    </a>
                  </div>
                )}

                {/* Floor Plans */}
                {(() => {
                  const plans = (gallery.floorPlans || []).filter((p) => !p.hidden);
                  if (plans.length === 0) return null;
                  return (
                    <div className="card p-4">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Floor Plans ({plans.length})</p>
                        <button onClick={openGalleryEditor} className="text-xs text-[#287db8] hover:underline">Manage →</button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {plans.map((p, i) => {
                          const src    = p.publicUrl || p.url;
                          const label  = p.fileName || p.name || `Floor Plan ${i + 1}`;
                          const isPdf  = p.fileType === "application/pdf" || src?.toLowerCase().endsWith(".pdf");
                          return isPdf ? (
                            <a key={i} href={src} target="_blank" rel="noopener noreferrer"
                              className="flex items-center gap-2 p-3 rounded-xl bg-gray-50 border border-gray-100 hover:border-[#287db8]/30 transition-colors group">
                              <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#287db8" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                              </svg>
                              <span className="text-xs font-medium text-[#0F172A] group-hover:text-[#287db8] transition-colors truncate">{label}</span>
                            </a>
                          ) : (
                            <div key={i} className="aspect-[4/3] rounded-lg overflow-hidden bg-gray-100 border border-gray-100">
                              <img src={src} alt={label} className="w-full h-full object-contain" />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Attached Files */}
                {(() => {
                  const files = gallery.attachedFiles || [];
                  if (files.length === 0) return null;
                  return (
                    <div className="card p-4">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Files ({files.length})</p>
                        <button onClick={openGalleryEditor} className="text-xs text-[#287db8] hover:underline">Manage →</button>
                      </div>
                      <div className="space-y-1.5">
                        {files.map((f, i) => (
                          <a key={i} href={f.url} target="_blank" rel="noopener noreferrer"
                            className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-gray-50 border border-gray-100 hover:border-[#287db8]/30 transition-colors group">
                            <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#94A3B8" strokeWidth="1.5">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                            </svg>
                            <span className="text-xs font-medium text-[#0F172A] group-hover:text-[#287db8] transition-colors truncate">{f.name || `File ${i + 1}`}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {/* ── PROPERTY SITE TAB ────────────────────────────────────────────── */}
        {tab === "property" && (
          <div className="prop-v2 w-full min-w-0 space-y-4">
            {/* Publish status */}
            <div className="flex items-center justify-between card p-4">
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">
                  {propSite.published ? "🟢 Website is live" : "⚫ Website is draft (not public)"}
                </p>
                {propSite.published && (
                  <a
                    href={`/${tenantSlug || ""}/property/${id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-[#287db8] underline underline-offset-2 hover:opacity-70"
                  >
                    View public website →
                  </a>
                )}
              </div>
              <button
                onClick={async () => {
                  if (demoGuard()) return;
                  const next = { ...propSite, published: !propSite.published };
                  setPropSite(next);
                  setSavingPropSite(true);
                  try {
                    const token = await auth.currentUser.getIdToken();
                    const res = await fetch(`/api/dashboard/bookings/${id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                      body: JSON.stringify({ propertyWebsite: next }),
                    });
                    if (res.ok) {
                      setBooking((b) => ({ ...b, propertyWebsite: next }));
                      setPropSiteMsg({ text: next.published ? "Website is now live." : "Website unpublished.", type: "success" });
                    } else {
                      const d = await res.json().catch(() => ({}));
                      setPropSiteMsg({ text: d.error || "Failed to update.", type: "error" });
                    }
                  } catch { setPropSiteMsg({ text: "Something went wrong.", type: "error" }); }
                  finally { setSavingPropSite(false); }
                }}
                disabled={savingPropSite}
                className={`px-4 py-2 text-sm font-semibold rounded-xl transition-colors disabled:opacity-60 ${
                  propSite.published
                    ? "bg-gray-100 text-gray-600 hover:bg-gray-200"
                    : "bg-green-500 text-white hover:bg-green-600"
                }`}
              >
                {savingPropSite ? "…" : propSite.published ? "Unpublish" : "Publish"}
              </button>
            </div>

            {propSiteMsg.text && (
              <div className={`text-sm px-4 py-2.5 rounded-xl ${
                propSiteMsg.type === "success"
                  ? "bg-green-50 border border-green-200 text-green-700"
                  : "bg-red-50 border border-red-200 text-red-700"
              }`}>{propSiteMsg.text}</div>
            )}

            {/* Internal section nav — one tab per CLAUDE.md section. Drafts bind
                to propSite state, so switching sections never loses edits. */}
            <div className="flex flex-wrap gap-1.5 border-b border-gray-100 pb-3" role="tablist" aria-label="Property website sections">
              {[
                ["details", "Details"],
                ["design",  "Design & Settings"],
                ["agents",  "Agents"],
                ["domain",  "Custom Domain"],
              ].map(([val, label]) => (
                <button key={val} type="button" role="tab" aria-selected={propSection === val}
                  onClick={() => setPropSection(val)}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                    propSection === val ? "bg-[#287db8] text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  }`}>
                  {label}
                </button>
              ))}
            </div>

            {/* ── DETAILS ─────────────────────────────────────────────── */}
            {propSection === "details" && (
            <div className="grid grid-cols-1 gap-4 items-start">

            {/* Template + Color Scheme — moved below for Design; Details holds property facts */}
            {/* Property details */}
            <div className="card">
              <h3 className="font-display text-[#287db8] text-base mb-5">Property Details</h3>
              <div className="space-y-4">
                {/* Auto-fill row */}
                <div className="flex items-center gap-3 p-3 rounded-[10px]" style={{ background: "#EEF4FA", border: "1px solid #DAE6F4" }}>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-[13px]" style={{ color: "#1E5A8A" }}>Auto-fill from MLS or Redfin</p>
                    <p className="text-[11px] mt-0.5" style={{ color: "#5478a0" }}>Paste a listing URL or MLS # to pull beds, baths, sqft, price, and description.</p>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    <input
                      type="text"
                      value={autofillSource}
                      onChange={(e) => setAutofillSource(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleAutofill()}
                      placeholder="URL or MLS #"
                      className="input-field text-xs" style={{ width: 160 }} />
                    <button onClick={handleAutofill} disabled={autofilling || !autofillSource.trim()}
                      className="btn-primary text-xs px-3 py-1.5 disabled:opacity-50 flex-shrink-0">
                      {autofilling ? "…" : "Auto-fill"}
                    </button>
                  </div>
                </div>
                {autofillMsg && (
                  <p className={`text-xs -mt-2 ${autofillMsg.includes("coming soon") || autofillMsg.includes("manually") ? "text-amber-600" : "text-green-600"}`}>{autofillMsg}</p>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label-field">Property Address</label>
                    <input type="text" value={propSite.address || ""}
                      onChange={(e) => setPropField("address", e.target.value)}
                      className="input-field w-full" placeholder={booking?.fullAddress || booking?.address} />
                  </div>
                  <div>
                    <label className="label-field">MLS Number</label>
                    <input type="text" value={propSite.mlsNumber || ""}
                      onChange={(e) => setPropField("mlsNumber", e.target.value)}
                      className="input-field w-full" placeholder="e.g. 24123456" />
                  </div>
                </div>

                {/* MLS Syndication toggle */}
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl">
                  <div>
                    <p className="text-sm font-medium text-[#0F172A]">MLS Syndication Links</p>
                    <p className="text-xs text-gray-400">Show Zillow, Redfin, and Realtor.com links in the agent gallery. Disable for non-real-estate jobs.</p>
                  </div>
                  <button type="button"
                    onClick={() => setPropField("mlsSyndication", !propSite.mlsSyndication)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${propSite.mlsSyndication ? "bg-[#287db8]" : "bg-gray-300"}`}>
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${propSite.mlsSyndication ? "translate-x-6" : "translate-x-1"}`} />
                  </button>
                </div>

                {/* Direct listing URLs — shown when syndication enabled */}
                {propSite.mlsSyndication && (
                  <div className="space-y-3 border border-[#287db8]/15 rounded-xl p-4 bg-[#EEF5FC]/50">
                    <p className="text-xs font-semibold text-[#287db8] uppercase tracking-wide">Direct Listing URLs</p>
                    <p className="text-xs text-gray-400 -mt-1">Paste the direct link to this property on each portal. If left blank, a generic address search link is used.</p>
                    {[
                      { label: "Zillow URL", field: "zillowUrl", placeholder: "https://www.zillow.com/homedetails/..." },
                      { label: "Redfin URL", field: "redfinUrl", placeholder: "https://www.redfin.com/..." },
                      { label: "Realtor.com URL", field: "realtorUrl", placeholder: "https://www.realtor.com/realestateandhomes-detail/..." },
                    ].map(({ label, field, placeholder }) => (
                      <div key={field}>
                        <label className="label-field">{label}</label>
                        <input type="url" value={propSite[field] || ""}
                          onChange={(e) => setPropField(field, e.target.value)}
                          className="input-field w-full" placeholder={placeholder} />
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="label-field !mb-0">Listing Price</label>
                      <VisToggle hidden={propSite.hidden_price} labelFor="price" onClick={() => setPropField("hidden_price", !propSite.hidden_price)} />
                    </div>
                    <input type="text" value={propSite.price || ""}
                      onChange={(e) => setPropField("price", e.target.value)}
                      className={`input-field w-full${propSite.hidden_price ? " opacity-40" : ""}`} placeholder="$450,000" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="label-field !mb-0">Property Type</label>
                      <VisToggle hidden={propSite.hidden_type} labelFor="property type" onClick={() => setPropField("hidden_type", !propSite.hidden_type)} />
                    </div>
                    <select value={propSite.type || ""} onChange={(e) => setPropField("type", e.target.value)}
                      className={`input-field w-full${propSite.hidden_type ? " opacity-40" : ""}`}>
                      <option value="">— Select —</option>
                      <option value="Single Family">Single Family</option>
                      <option value="Condo / Townhome">Condo / Townhome</option>
                      <option value="Multi-Family">Multi-Family</option>
                      <option value="Land">Land</option>
                      <option value="Commercial">Commercial</option>
                      <option value="Luxury Estate">Luxury Estate</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: "Beds",          field: "beds",      placeholder: "4"    },
                    { label: "Baths",         field: "baths",     placeholder: "2.5"  },
                    { label: "Sq Ft",         field: "sqft",      placeholder: "2,200"},
                    { label: "Lot Acres",     field: "lotAcres",  placeholder: "0.25" },
                    { label: "Parking Spots", field: "parking",   placeholder: "2"    },
                    { label: "Year Built",    field: "yearBuilt", placeholder: "2005" },
                  ].map(({ label, field, placeholder }) => (
                    <div key={field}>
                      <div className="flex items-center justify-between mb-1">
                        <label className="label-field !mb-0">{label}</label>
                        <VisToggle hidden={propSite[`hidden_${field}`]} labelFor={label.toLowerCase()} onClick={() => setPropField(`hidden_${field}`, !propSite[`hidden_${field}`])} />
                      </div>
                      <input type="text" value={propSite[field] || ""}
                        onChange={(e) => setPropField(field, e.target.value)}
                        className={`input-field w-full${propSite[`hidden_${field}`] ? " opacity-40" : ""}`}
                        placeholder={placeholder} />
                    </div>
                  ))}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="label-field !mb-0">Property Description</label>
                    <VisToggle hidden={propSite.hidden_description} labelFor="description" onClick={() => setPropField("hidden_description", !propSite.hidden_description)} />
                  </div>
                  <textarea
                    value={propSite.description || ""}
                    onChange={(e) => setPropField("description", e.target.value)}
                    rows={5}
                    placeholder="Describe the property — highlights, neighborhood, recent upgrades…"
                    className={`input-field w-full resize-y${propSite.hidden_description ? " opacity-40" : ""}`}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="label-field !mb-0">Features (one per line)</label>
                    <VisToggle hidden={propSite.hidden_features} labelFor="features" onClick={() => setPropField("hidden_features", !propSite.hidden_features)} />
                  </div>
                  <textarea
                    value={(propSite.features || []).join("\n")}
                    onChange={(e) => setPropField("features", e.target.value.split("\n"))}
                    rows={4}
                    placeholder={"Hardwood floors\nGranite countertops\nAttached 2-car garage"}
                    className={`input-field w-full resize-y text-sm${propSite.hidden_features ? " opacity-40" : ""}`}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="label-field !mb-0">Video Tour URL (YouTube / Vimeo)</label>
                    <VisToggle hidden={propSite.hidden_videoUrl} labelFor="video tour URL" onClick={() => setPropField("hidden_videoUrl", !propSite.hidden_videoUrl)} />
                  </div>
                  <input type="url" value={propSite.videoUrl || ""}
                    onChange={(e) => setPropField("videoUrl", e.target.value)}
                    className={`input-field w-full${propSite.hidden_videoUrl ? " opacity-40" : ""}`} placeholder="https://youtube.com/watch?v=..." />
                </div>
              </div>
            </div>
            </div>
            )}

            {/* ── DESIGN & SETTINGS ───────────────────────────────────── */}
            {propSection === "design" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">

            {/* Template + Color Scheme */}
            <div className="card">
              <h3 className="font-display text-[#287db8] text-base mb-1">Template & Style</h3>
              <p className="text-xs text-gray-400 mb-5">Choose a layout and color scheme for the public property website.</p>

              {/* Template selector */}
              <div className="mb-5">
                <label className="label-field mb-2">Layout Template</label>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { id: "modern",  label: "Modern",  desc: "Full-bleed hero, dark overlays" },
                    { id: "classic", label: "Classic", desc: "Clean white, contained hero" },
                    { id: "luxury",  label: "Luxury",  desc: "Editorial split, dark panels" },
                  ].map((t) => (
                    <button key={t.id} type="button"
                      onClick={() => { setPropField("template", t.id); setPropField("colorPreset", "preset1"); }}
                      className={`text-left p-3 rounded-lg border-2 transition-all ${
                        (propSite.template || "modern") === t.id
                          ? "border-[#287db8] bg-[#287db8]/5"
                          : "border-gray-200 hover:border-[#287db8]/30"
                      }`}>
                      <p className={`text-sm font-semibold ${(propSite.template || "modern") === t.id ? "text-[#287db8]" : "text-[#0F172A]"}`}>{t.label}</p>
                      <p className="text-xs text-gray-400 mt-0.5 leading-snug">{t.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Color preset */}
              {(() => {
                const PRESETS = {
                  modern:  [{ id: "preset1", label: "Navy & Gold",        primary: "#287db8", accent: "#c9a96e" }, { id: "preset2", label: "Charcoal & Emerald", primary: "#1a1a2e", accent: "#10b981" }],
                  classic: [{ id: "preset1", label: "Blue & Brass",       primary: "#1e3a5f", accent: "#b08d57" }, { id: "preset2", label: "Forest & Gold",      primary: "#1a3a2a", accent: "#c8a96e" }],
                  luxury:  [{ id: "preset1", label: "Obsidian & Champagne",primary: "#0d0d0d", accent: "#d4af8a" }, { id: "preset2", label: "Slate & Rose Gold",  primary: "#1e2433", accent: "#c9848a" }],
                };
                const tmpl   = propSite.template || "modern";
                const presets = PRESETS[tmpl] || PRESETS.modern;
                const current = propSite.colorPreset || "preset1";
                return (
                  <div>
                    <label className="label-field mb-2">Color Scheme</label>
                    <div className="flex flex-wrap gap-2">
                      {presets.map((p) => (
                        <button key={p.id} type="button"
                          onClick={() => setPropField("colorPreset", p.id)}
                          className={`flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-sm transition-all ${
                            current === p.id ? "border-[#287db8]" : "border-gray-200 hover:border-[#287db8]/30"
                          }`}>
                          <span className="flex gap-1">
                            <span className="w-4 h-4 rounded-full border border-white/30 shadow-sm" style={{ background: p.primary }} />
                            <span className="w-4 h-4 rounded-full border border-white/30 shadow-sm" style={{ background: p.accent }} />
                          </span>
                          <span className={current === p.id ? "font-semibold text-[#287db8]" : "text-gray-600"}>{p.label}</span>
                        </button>
                      ))}
                      <button type="button"
                        onClick={() => setPropField("colorPreset", "custom")}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-sm transition-all ${
                          current === "custom" ? "border-[#287db8]" : "border-gray-200 hover:border-[#287db8]/30"
                        }`}>
                        <span className={current === "custom" ? "font-semibold text-[#287db8]" : "text-gray-600"}>Custom…</span>
                      </button>
                    </div>
                    {current === "custom" && (
                      <div className="flex gap-4 mt-3">
                        <div>
                          <label className="label-field text-xs">Primary Color</label>
                          <div className="flex items-center gap-2 mt-1">
                            <input type="color" value={propSite.customPrimary || "#287db8"}
                              onChange={(e) => setPropField("customPrimary", e.target.value)}
                              className="w-9 h-9 rounded cursor-pointer border border-gray-200" />
                            <input type="text" value={propSite.customPrimary || "#287db8"}
                              onChange={(e) => setPropField("customPrimary", e.target.value)}
                              className="input-field w-28 text-xs font-mono" />
                          </div>
                        </div>
                        <div>
                          <label className="label-field text-xs">Accent Color</label>
                          <div className="flex items-center gap-2 mt-1">
                            <input type="color" value={propSite.customAccent || "#c9a96e"}
                              onChange={(e) => setPropField("customAccent", e.target.value)}
                              className="w-9 h-9 rounded cursor-pointer border border-gray-200" />
                            <input type="text" value={propSite.customAccent || "#c9a96e"}
                              onChange={(e) => setPropField("customAccent", e.target.value)}
                              className="input-field w-28 text-xs font-mono" />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Display settings */}
            <div className="card">
              <h3 className="font-display text-[#287db8] text-base mb-5">Website Settings</h3>
              <div className="space-y-4">
                <div>
                  <label className="label-field">Custom Property Name</label>
                  <input type="text" value={propSite.customName || ""}
                    onChange={(e) => setPropField("customName", e.target.value)}
                    className="input-field w-full" placeholder={booking?.fullAddress || "Displays address by default"} />
                  <p className="text-xs text-gray-400 mt-1">Leave blank to show the property address.</p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label-field">Property Status</label>
                    <select value={propSite.status || ""} onChange={(e) => setPropField("status", e.target.value)}
                      className="input-field w-full">
                      <option value="">— None —</option>
                      <option value="For Sale">For Sale</option>
                      <option value="Coming Soon">Coming Soon</option>
                      <option value="Pending">Pending</option>
                      <option value="Sold">Sold</option>
                    </select>
                  </div>
                  <div>
                    <label className="label-field">MLS Live Date</label>
                    <input type="date" value={propSite.mlsLiveDate || ""}
                      onChange={(e) => setPropField("mlsLiveDate", e.target.value)}
                      className="input-field w-full" />
                    <p className="text-xs text-gray-400 mt-1">Status → "For Sale" automatically on this day.</p>
                  </div>
                </div>
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl">
                  <div>
                    <p className="text-sm font-medium text-[#0F172A]">Branded website</p>
                    <p className="text-xs text-gray-400">Show your business name and logo on the listing page</p>
                  </div>
                  <button type="button"
                    onClick={() => setPropField("branded", propSite.branded === false ? true : false)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${propSite.branded !== false ? "bg-[#287db8]" : "bg-gray-300"}`}>
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${propSite.branded !== false ? "translate-x-6" : "translate-x-1"}`} />
                  </button>
                </div>
              </div>
            </div>

            </div>
            )}

            {/* ── AGENTS — up to 4 listing agents ─────────────────────── */}
            {propSection === "agents" && (
            <div className="card">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-[#287db8] text-base">Listing Agents</h3>
                {propSite.showAgentBranding !== false && (propSite.coAgents?.length || 0) < 3 && (
                  <button type="button"
                    onClick={() => setPropField("coAgents", [...(propSite.coAgents || []), { name: "", email: "", phone: "", brokerage: "", photo: "" }])}
                    className="text-xs text-[#287db8] border border-[#287db8]/20 px-2.5 py-1 rounded hover:bg-[#287db8]/5 transition-colors">
                    + Add Agent
                  </button>
                )}
              </div>

              {/* Toggle: show agent branding on the public website at all */}
              <div className="flex items-start justify-between gap-4 mb-5 pb-4 border-b border-gray-100">
                <div>
                  <p className="text-sm font-medium text-[#0F172A]">Show agent branding on website</p>
                  <p className="text-xs text-gray-400 mt-0.5">Turn off if the agent doesn&apos;t want their name/photo/contact on the property website.</p>
                </div>
                <button type="button"
                  onClick={() => setPropField("showAgentBranding", propSite.showAgentBranding === false)}
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 mt-0.5 ${propSite.showAgentBranding !== false ? "bg-[#287db8]" : "bg-gray-300"}`}>
                  <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${propSite.showAgentBranding !== false ? "translate-x-4" : "translate-x-0.5"}`} />
                </button>
              </div>

              {propSite.showAgentBranding === false ? (
                <p className="text-xs text-gray-400 italic">Agent branding is hidden on the public website.</p>
              ) : (<>

              {/* Primary agent (agent 1 — uses existing flat fields) */}
              <div className="p-4 border border-gray-200 rounded-xl mb-3">
                <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-3">Agent 1 (Primary)</p>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="label-field">Name</label>
                      <input type="text" value={propSite.agentName || ""}
                        onChange={(e) => setPropField("agentName", e.target.value)}
                        className="input-field w-full" placeholder={booking?.clientName} />
                    </div>
                    <div>
                      <label className="label-field">Brokerage</label>
                      <input type="text" value={propSite.agentBrokerage || ""}
                        onChange={(e) => setPropField("agentBrokerage", e.target.value)}
                        className="input-field w-full" placeholder="RE/MAX" />
                    </div>
                    <div>
                      <label className="label-field">Phone</label>
                      <input type="tel" value={propSite.agentPhone || ""}
                        onChange={(e) => setPropField("agentPhone", e.target.value)}
                        className="input-field w-full" placeholder={booking?.clientPhone} />
                    </div>
                    <div>
                      <label className="label-field">Email</label>
                      <input type="email" value={propSite.agentEmail || ""}
                        onChange={(e) => setPropField("agentEmail", e.target.value)}
                        className="input-field w-full" placeholder={booking?.clientEmail} />
                    </div>
                  </div>
                  <AgentImageField
                    label="Headshot"
                    value={propSite.agentPhoto || ""}
                    onChange={(url) => setPropField("agentPhoto", url)}
                    folder="agent-photos"
                    placeholder="https://..."
                    preview="circle"
                  />
                  <AgentImageField
                    label="Brokerage Logo"
                    value={propSite.agentLogoUrl || ""}
                    onChange={(url) => setPropField("agentLogoUrl", url)}
                    folder="agent-logos"
                    placeholder="https://... or upload"
                    hint="Shown on the property website next to the agent card."
                    preview="rect"
                  />
                </div>
              </div>

              {/* Co-agents (agents 2–4) */}
              {(propSite.coAgents || []).map((agent, i) => (
                <div key={i} className="p-4 border border-gray-200 rounded-xl mb-3">
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Agent {i + 2}</p>
                    <button type="button"
                      onClick={() => setPropField("coAgents", (propSite.coAgents || []).filter((_, idx) => idx !== i))}
                      className="text-xs text-red-400 hover:text-red-600">Remove</button>
                  </div>
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="label-field">Name</label>
                        <input type="text" value={agent.name || ""}
                          onChange={(e) => {
                            const arr = [...(propSite.coAgents || [])];
                            arr[i] = { ...arr[i], name: e.target.value };
                            setPropField("coAgents", arr);
                          }}
                          className="input-field w-full" placeholder="Agent name" />
                      </div>
                      <div>
                        <label className="label-field">Brokerage</label>
                        <input type="text" value={agent.brokerage || ""}
                          onChange={(e) => {
                            const arr = [...(propSite.coAgents || [])];
                            arr[i] = { ...arr[i], brokerage: e.target.value };
                            setPropField("coAgents", arr);
                          }}
                          className="input-field w-full" placeholder="RE/MAX" />
                      </div>
                      <div>
                        <label className="label-field">Phone</label>
                        <input type="tel" value={agent.phone || ""}
                          onChange={(e) => {
                            const arr = [...(propSite.coAgents || [])];
                            arr[i] = { ...arr[i], phone: e.target.value };
                            setPropField("coAgents", arr);
                          }}
                          className="input-field w-full" />
                      </div>
                      <div>
                        <label className="label-field">Email</label>
                        <input type="email" value={agent.email || ""}
                          onChange={(e) => {
                            const arr = [...(propSite.coAgents || [])];
                            arr[i] = { ...arr[i], email: e.target.value };
                            setPropField("coAgents", arr);
                          }}
                          className="input-field w-full" />
                      </div>
                    </div>
                    <AgentImageField
                      label="Headshot"
                      value={agent.photo || ""}
                      onChange={(url) => {
                        const arr = [...(propSite.coAgents || [])];
                        arr[i] = { ...arr[i], photo: url };
                        setPropField("coAgents", arr);
                      }}
                      folder="agent-photos"
                      placeholder="https://..."
                      preview="circle"
                    />
                  </div>
                </div>
              ))}
              </>)}
            </div>
            )}

            {/* ── CUSTOM DOMAIN (self-serve, auto-connected) ──────────── */}
            {propSection === "domain" && (
            <ListingDomainPanel listingId={id} tenantSlug={tenantSlug} />
            )}

            <div className="flex items-center gap-4">
              <button onClick={savePropSite} disabled={savingPropSite} className="btn-primary px-8 py-3">
                {savingPropSite ? "Saving…" : "Save Property Website"}
              </button>
              {propSite.published && (
                <a
                  href={`/${tenantSlug || ""}/property/${id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-[#287db8] underline underline-offset-2 hover:opacity-70"
                >
                  Preview website →
                </a>
              )}
            </div>
          </div>
        )}

        {/* ── MARKETING TAB ─────────────────────────────────────────────────── */}
        {tab === "marketing" && (
          <div className="mkt-v2 w-full min-w-0 space-y-4">
            <style dangerouslySetInnerHTML={{ __html: `
.mkt-v2 .mk-promo{display:flex;flex-wrap:wrap;gap:16px;align-items:stretch}
.mkt-v2 .mk-qr{flex:0 1 320px}
.mkt-v2 .mk-broch{flex:1 1 380px;min-width:min(380px,100%)}
.mkt-v2 .mk-nums{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.mkt-v2 .mk-prevgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px}
.mkt-v2 .mk-choose{max-height:52vh;overflow:auto;padding-right:4px}
@media (max-width:560px){.mkt-v2 .mk-nums{grid-template-columns:1fr}}
`}} />

            {/* Listing URL — the real published site link (copy to clipboard, open) */}
            {listingUrl && propSite.published && (
              <div className="card p-5">
                <p className="text-xs uppercase tracking-wide text-gray-400 mb-3">Listing URL</p>
                <div className="flex gap-2 items-center flex-wrap">
                  <input readOnly value={listingUrl}
                    className="flex-1 min-w-[220px] input-field text-sm bg-gray-50 text-gray-600" />
                  <button
                    onClick={() => { navigator.clipboard.writeText(listingUrl); toast("Link copied."); }}
                    className="px-4 py-2 text-sm font-medium rounded-xl bg-[#287db8] text-white hover:bg-[#287db8]/90 transition-colors flex-shrink-0">
                    Copy
                  </button>
                  <a href={listingUrl} target="_blank" rel="noopener noreferrer"
                    className="px-4 py-2 text-sm font-medium rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors flex-shrink-0">
                    ↗ Open
                  </a>
                </div>
              </div>
            )}

            {/* Analytics — full width, real refresh, unavailable vs zero states */}
            <div className="card p-5">
              <div className="flex items-center justify-between mb-4">
                <p className="text-xs uppercase tracking-wide text-gray-400">Listing Analytics</p>
                <button onClick={loadAnalytics} disabled={analyticsLoading}
                  className="text-xs text-[#287db8] hover:underline disabled:opacity-50">
                  {analyticsLoading ? "Loading…" : "↻ Refresh"}
                </button>
              </div>
              {analyticsLoading && !analytics ? (
                <div className="flex justify-center py-6">
                  <div className="w-5 h-5 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
                </div>
              ) : (() => {
                // "Unavailable" (dash) when analytics have not loaded / the site
                // isn't published yet; a real "0" once loaded so a zero reads as
                // genuinely zero, not missing.
                const has = !!analytics;
                const views = has ? (analytics.views ?? 0) : null;
                const inq   = has ? (analytics.inquiries?.length ?? 0) : null;
                const conv  = has ? (views > 0 ? `${((inq / views) * 100).toFixed(1)}%` : "0%") : null;
                const cell = (v) => (v === null ? "—" : v);
                return (
                  <>
                    <div className="mk-nums mb-3">
                      {[["Page Views", cell(views)], ["Inquiries", cell(inq)], ["Conversion", cell(conv)]].map(([label, val]) => (
                        <div key={label} className="text-center p-4 bg-gray-50 rounded-lg">
                          <p className="text-3xl font-bold text-[#287db8] tabular-nums">{val}</p>
                          <p className="text-xs text-gray-500 mt-1">{label}</p>
                        </div>
                      ))}
                    </div>
                    {!has && (
                      <p className="text-xs text-gray-400">{propSite.published ? "Analytics not available yet — refresh to load." : "Publish the property website to start collecting analytics."}</p>
                    )}
                    {has && views === 0 && (
                      <p className="text-xs text-gray-400">No views yet. Share the listing URL to start tracking traffic.</p>
                    )}
                    {analytics?.lastViewedAt && (
                      <p className="text-xs text-gray-400">Last viewed: {new Date(analytics.lastViewedAt).toLocaleString()}</p>
                    )}
                  </>
                );
              })()}
            </div>

            {/* QR Code + Brochure — each sizes to its own content */}
            <div className="mk-promo">
              {/* QR Code — authorized destination (the published listing URL) + high-res export */}
              {listingUrl && (
                <div className="card p-5 mk-qr">
                  <p className="text-xs uppercase tracking-wide text-gray-400 mb-4">QR Code</p>
                  <div className="flex items-start gap-4">
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(listingUrl)}&size=120x120&margin=4`}
                      alt="QR code for the listing URL"
                      className="w-24 h-24 border border-gray-100 rounded-lg flex-shrink-0"
                    />
                    <div className="flex-1 space-y-2 min-w-0">
                      <p className="text-sm text-gray-600 leading-snug">Perfect for yard signs, flyers, and business cards.</p>
                      <a
                        href={`https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(listingUrl)}&size=600x600&margin=10`}
                        download="listing-qr.png"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-xs font-medium text-[#287db8] hover:underline">
                        ↓ Download high-res QR
                      </a>
                    </div>
                  </div>
                </div>
              )}

              {/* Brochure — real brochure link + inline cover+4 preview + modal picker */}
              <div className="card p-5 mk-broch">
                <p className="text-xs uppercase tracking-wide text-gray-400 mb-4">Print Brochure</p>
                <p className="text-sm text-gray-600 mb-4 leading-snug">One-page property brochure with photos, stats, agent info, and QR code. Ready to print or save as PDF.</p>
                {tenantSlug ? (
                  <a
                    href={`/${tenantSlug}/property/${id}/brochure`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-xl bg-[#287db8] text-white hover:bg-[#287db8]/90 transition-colors">
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                    </svg>
                    Open Brochure →
                  </a>
                ) : (
                  <p className="text-xs text-gray-400">Save the property website first to generate a brochure.</p>
                )}

                {tenantSlug && images.length > 0 && (() => {
                  const usablePhotos = images.filter((m) => !m.hidden).map((m) => ({ key: m.key, url: m.url, name: m.fileName || m.name || "" }));
                  const selKeys = propSite.brochureImageKeys || [];
                  const chosen = selKeys.map((k) => usablePhotos.find((p) => p.key === k)).filter(Boolean);
                  // Inline: only the cover + up to four chosen photos. With no
                  // explicit selection the brochure falls back to the first
                  // gallery photos, so preview those as the default order.
                  const effective = (chosen.length ? chosen : usablePhotos).slice(0, 5);
                  return (
                    <div className="mt-5 pt-5 border-t border-gray-100">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <p className="text-xs uppercase tracking-wide text-gray-400">Brochure Photos</p>
                        <button
                          onClick={() => { setBrochureDraft(selKeys); setBrochurePage(0); setBrochureMsg({ text: "", type: "" }); setBrochurePickerOpen(true); }}
                          className="text-xs font-medium text-[#287db8] hover:underline flex-shrink-0">
                          {chosen.length ? "Edit photos & order" : "Choose photos"}
                        </button>
                      </div>
                      <p className="text-xs text-gray-500 mb-3 leading-snug">
                        {chosen.length
                          ? `${chosen.length} photo${chosen.length === 1 ? "" : "s"} chosen — first is the cover, next four fill the grid.`
                          : "Using the first gallery photos automatically. Choose to hand-pick and order them."}
                      </p>
                      <div className="mk-prevgrid">
                        {effective.map((p, i) => (
                          <div key={p.key} className="relative aspect-[4/3] rounded-lg overflow-hidden bg-gray-100 border border-gray-100">
                            <img src={p.url} alt={p.name} loading="lazy" className="w-full h-full object-cover" />
                            {i === 0 && (
                              <span className="absolute bottom-0 inset-x-0 bg-[#287db8] text-white text-[10px] font-bold tracking-wide text-center py-0.5">★ COVER</span>
                            )}
                          </div>
                        ))}
                      </div>
                      {brochureMsg.text && (
                        <p className={`text-xs mt-2 ${brochureMsg.type === "success" ? "text-emerald-600" : "text-red-500"}`}>{brochureMsg.text}</p>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

{/* Inquiries */}
            {analytics?.inquiries?.length > 0 && (
              <div className="card p-5">
                <p className="text-xs uppercase tracking-wide text-gray-400 mb-4">
                  Inquiries ({analytics.inquiries.length})
                </p>
                <div className="divide-y divide-gray-100">
                  {analytics.inquiries.map((inq) => (
                    <div key={inq.id} className="py-3 grid grid-cols-3 gap-3 text-sm">
                      <div>
                        <p className="font-medium text-[#0F172A]">{inq.name}</p>
                        <a href={`mailto:${inq.email}`} className="text-xs text-[#287db8] hover:underline">{inq.email}</a>
                        {inq.phone && <p className="text-xs text-gray-400">{inq.phone}</p>}
                      </div>
                      <div className="col-span-2">
                        <p className="text-gray-600 leading-snug">{inq.message}</p>
                        {inq.createdAt && (
                          <p className="text-xs text-gray-400 mt-1">{new Date(inq.createdAt).toLocaleString()}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {analytics && analytics.inquiries?.length === 0 && (
              <div className="text-center py-6 text-sm text-gray-400 card">
                No inquiries yet. Share the listing URL to start getting leads.
              </div>
            )}

            {/* Brochure photo picker — bounded, scrollable, paginated; ordered
                selection with keyboard ordering, cover designation, cancel/save,
                and the existing default order via "Reset to default". */}
            {brochurePickerOpen && (() => {
              const usablePhotos = images.filter((m) => !m.hidden).map((m) => ({ key: m.key, url: m.url, name: m.fileName || m.name || "" }));
              const PAGE = 24;
              const pageCount = Math.max(1, Math.ceil(usablePhotos.length / PAGE));
              const page = Math.min(brochurePage, pageCount - 1);
              const pageItems = usablePhotos.slice(page * PAGE, page * PAGE + PAGE);
              const moveDraft = (idx, dir) => {
                setBrochureDraft((arr) => {
                  const next = [...arr];
                  const j = idx + dir;
                  if (j < 0 || j >= next.length) return next;
                  [next[idx], next[j]] = [next[j], next[idx]];
                  return next;
                });
              };
              const selected = brochureDraft.map((k) => usablePhotos.find((p) => p.key === k)).filter(Boolean);
              return (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
                  role="dialog" aria-modal="true" aria-label="Choose brochure photos"
                  onClick={() => { if (!savingBrochure) setBrochurePickerOpen(false); }}>
                  <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col"
                    onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 flex-shrink-0">
                      <div>
                        <h3 className="text-base font-semibold text-[#0F172A]">Brochure photos</h3>
                        <p className="text-xs text-gray-500 mt-0.5">First photo is the cover; the next four fill the grid.</p>
                      </div>
                      <button onClick={() => { if (!savingBrochure) setBrochurePickerOpen(false); }}
                        aria-label="Close" className="text-gray-400 hover:text-gray-600 p-1">
                        <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                      </button>
                    </div>

                    <div className="overflow-y-auto px-5 py-4 flex-1 min-h-0">
                      {/* Ordered selection with keyboard ordering */}
                      {selected.length > 0 && (
                        <div className="mb-4">
                          <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Selected order ({selected.length})</p>
                          <ol className="flex flex-wrap gap-2">
                            {selected.map((p, i) => (
                              <li key={p.key}
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); moveDraft(i, -1); }
                                  else if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); moveDraft(i, 1); }
                                  else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); setBrochureDraft((arr) => arr.filter((k) => k !== p.key)); }
                                }}
                                className="relative w-20 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#287db8] rounded-lg"
                                aria-label={`Position ${i + 1}${i === 0 ? ", cover" : ""}. Arrow keys to reorder, Delete to remove.`}>
                                <div className="aspect-[4/3] rounded-lg overflow-hidden bg-gray-100 border border-gray-200">
                                  <img src={p.url} alt={p.name} loading="lazy" className="w-full h-full object-cover" />
                                </div>
                                <span className={`absolute top-1 left-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold ${i === 0 ? "bg-[#287db8] text-white" : "bg-black/60 text-white"}`}>{i === 0 ? "★" : i + 1}</span>
                                <div className="mt-1 flex items-center justify-center gap-1">
                                  <button type="button" onClick={() => moveDraft(i, -1)} disabled={i === 0} aria-label="Move earlier"
                                    className="text-gray-400 hover:text-[#287db8] disabled:opacity-30 text-xs leading-none p-0.5">◀</button>
                                  <button type="button" onClick={() => setBrochureDraft((arr) => arr.filter((k) => k !== p.key))} aria-label="Remove"
                                    className="text-gray-400 hover:text-red-500 text-xs leading-none p-0.5">✕</button>
                                  <button type="button" onClick={() => moveDraft(i, 1)} disabled={i === selected.length - 1} aria-label="Move later"
                                    className="text-gray-400 hover:text-[#287db8] disabled:opacity-30 text-xs leading-none p-0.5">▶</button>
                                </div>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {/* Paginated photo grid — click to add/remove */}
                      <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">All photos ({usablePhotos.length})</p>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                        {pageItems.map((p) => {
                          const idx = brochureDraft.indexOf(p.key);
                          const chosen = idx !== -1;
                          return (
                            <button key={p.key} type="button"
                              onClick={() => setBrochureDraft((arr) => chosen ? arr.filter((k) => k !== p.key) : [...arr, p.key])}
                              aria-pressed={chosen}
                              className={`relative aspect-[4/3] rounded-lg overflow-hidden border-2 transition-colors ${chosen ? "border-[#287db8]" : "border-transparent hover:border-gray-300"}`}>
                              <img src={p.url} alt={p.name} loading="lazy" className="w-full h-full object-cover" />
                              {chosen && (
                                <span className={`absolute top-1 left-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold ${idx === 0 ? "bg-[#287db8] text-white" : "bg-black/60 text-white"}`}>{idx === 0 ? "★" : idx + 1}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {pageCount > 1 && (
                        <div className="flex items-center justify-center gap-3 mt-4 text-sm">
                          <button type="button" disabled={page === 0} onClick={() => setBrochurePage(page - 1)}
                            className="px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40">Prev</button>
                          <span className="text-xs text-gray-500">Page {page + 1} of {pageCount}</span>
                          <button type="button" disabled={page >= pageCount - 1} onClick={() => setBrochurePage(page + 1)}
                            className="px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40">Next</button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3 px-5 py-4 border-t border-gray-100 flex-shrink-0">
                      <button type="button" onClick={() => setBrochureDraft([])}
                        disabled={savingBrochure || brochureDraft.length === 0}
                        className="text-xs font-medium text-gray-500 hover:text-gray-700 disabled:opacity-40">Reset to default</button>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => { if (!savingBrochure) setBrochurePickerOpen(false); }}
                          disabled={savingBrochure}
                          className="px-4 py-2 text-sm font-medium rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
                        <button type="button"
                          onClick={async () => { const ok = await saveBrochurePhotos(brochureDraft); if (ok !== false) setBrochurePickerOpen(false); }}
                          disabled={savingBrochure}
                          className="px-4 py-2 text-sm font-semibold rounded-xl bg-[#287db8] text-white hover:bg-[#287db8]/90 disabled:opacity-50">
                          {savingBrochure ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* ── ACTIVITY TAB ─────────────────────────────────────────────────── */}
        {tab === "activity" && (
          <div className="act-v2 w-full min-w-0">
            <style dangerouslySetInnerHTML={{ __html: `
.act-v2 .av-row{display:grid;grid-template-columns:150px 1fr 120px 110px;gap:14px;align-items:start;padding:13px 4px;border-top:1px solid #eef1f4}
.act-v2 .av-row:first-of-type{border-top:0}
.act-v2 .av-when{font-size:12px;color:#64748b;font-variant-numeric:tabular-nums;white-space:nowrap}
.act-v2 .av-cat{font-size:11px;font-weight:600;padding:3px 9px;border-radius:999px;white-space:nowrap;justify-self:start}
.act-v2 .av-actions{justify-self:end}
@media (max-width:720px){
  .act-v2 .av-row{grid-template-columns:1fr auto;gap:6px 12px}
  .act-v2 .av-when{grid-row:1;grid-column:1}
  .act-v2 .av-cat{grid-row:1;grid-column:2;justify-self:end}
  .act-v2 .av-body{grid-row:2;grid-column:1 / -1}
  .act-v2 .av-actions{grid-row:3;grid-column:1 / -1;justify-self:start}
}
`}} />
            {(() => {
              const catOf = (t) =>
                ["payment","refund","payment_failed","manual","invoice_sent","reminder_sent","deposit_link"].includes(t) ? "payments"
                : ["gallery_delivered","delivered","view","download","download_zip","download_video"].includes(t) ? "gallery"
                : String(t || "").includes("revision") ? "revisions"
                : "other";
              const catMeta = {
                payments:  { label: "Payments",  cls: "text-emerald-700 bg-emerald-50" },
                gallery:   { label: "Gallery",   cls: "text-indigo-600 bg-indigo-50" },
                revisions: { label: "Revisions", cls: "text-violet-700 bg-violet-50" },
                other:     { label: "Other",     cls: "text-gray-500 bg-gray-100" },
              };
              // Revenue gating first: hide money entries from members without
              // "View Revenue & Pricing" (exactly as before), then filter by
              // the chosen category, then paginate.
              const visible = activityLog.filter((ev) => canViewRevenue || !["payment","refund","payment_failed","manual","invoice_sent","reminder_sent","deposit_link"].includes(ev.type));
              const counts = { all: visible.length, payments: 0, gallery: 0, revisions: 0, other: 0 };
              visible.forEach((ev) => { counts[catOf(ev.type)]++; });
              const cats = canViewRevenue
                ? [["all","All"],["payments","Payments"],["gallery","Gallery"],["revisions","Revisions"],["other","Other"]]
                : [["all","All"],["gallery","Gallery"],["revisions","Revisions"],["other","Other"]];
              const matched = visible.filter((ev) => actCat === "all" || catOf(ev.type) === actCat);
              const shown = matched.slice(0, actLimit);
              return (
            <div className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex flex-wrap gap-1.5">
                  {cats.map(([val, label]) => (
                    <button key={val} onClick={() => { setActCat(val); setActLimit(25); }}
                      aria-pressed={actCat === val}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                        actCat === val ? "bg-[#287db8] text-white" : "bg-gray-100 text-gray-500 hover:bg-gray-200"
                      }`}>
                      {label}
                      <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold ${
                        actCat === val ? "bg-white/25 text-white" : "bg-white text-gray-500"
                      }`}>{counts[val] ?? 0}</span>
                    </button>
                  ))}
                </div>
                <button onClick={() => loadActivity()}
                  className="text-xs text-[#287db8] hover:underline flex-shrink-0">Refresh</button>
              </div>

              {activityLoading ? (
                <div className="flex justify-center py-8">
                  <div className="w-4 h-4 border-2 border-[#287db8]/30 border-t-[#287db8] rounded-full animate-spin" />
                </div>
              ) : matched.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-6">{activityLog.length === 0 ? "No activity yet. Emails, links, deliveries, payments, and gallery views will appear here." : "No activity in this category."}</p>
              ) : (
                <div className="space-y-0">
                  {shown
                    .map((ev) => {
                    const icons = {
                      invoice_sent:     { icon: "🧾", label: "Invoice emailed",      color: "text-amber-700 bg-amber-50" },
                      reminder_sent:    { icon: "⏰", label: "Payment reminder sent", color: "text-amber-700 bg-amber-50" },
                      deposit_link:     { icon: "🔗", label: "Deposit link",          color: "text-blue-700 bg-blue-50" },
                      agent_access:     { icon: "🔑", label: "Agent access sent",     color: "text-purple-700 bg-purple-50" },
                      gallery_delivered:{ icon: "📨", label: "Gallery delivered",     color: "text-indigo-600 bg-indigo-50" },
                      delivered:        { icon: "📨", label: "Gallery delivered",     color: "text-indigo-600 bg-indigo-50" },
                      view:             { icon: "👁", label: "Gallery viewed",        color: "text-blue-600 bg-blue-50" },
                      download:         { icon: "⬇", label: "File downloaded",        color: "text-green-600 bg-green-50" },
                      download_zip:     { icon: "⬇", label: `Downloaded all media${ev.format === "package" ? " (Print + Web/MLS)" : ""}`, color: "text-green-600 bg-green-50" },
                      download_video:   { icon: "🎬", label: "Video downloaded",      color: "text-green-600 bg-green-50" },
                      payment:          { icon: "💳", label: ev.amount ? `Paid balance ($${Number(ev.amount).toLocaleString()})` : "Payment received", color: "text-emerald-700 bg-emerald-50" },
                      refund:           { icon: "💸", label: "Refund issued",         color: "text-rose-600 bg-rose-50" },
                      payment_failed:   { icon: "⚠️", label: "Payment failed",        color: "text-red-600 bg-red-50" },
                      reschedule:       { icon: "📅", label: "Rescheduled", color: "text-blue-600 bg-blue-50" },
                      postponed:        { icon: "⏸️", label: "Postponed", color: "text-amber-600 bg-amber-50" },
                      cancelled:        { icon: "🚫", label: "Booking cancelled", color: "text-red-600 bg-red-50" },
                      reschedule_notice:{ icon: "📅", label: "Reschedule notice sent", color: "text-blue-600 bg-blue-50" },
                      status:           { icon: "🔄", label: `Status: ${String(ev.status || "").replace(/_/g, " ")}`, color: "text-gray-600 bg-gray-50" },
                      note:             { icon: "📝", label: "Note",                  color: "text-gray-600 bg-gray-50" },
                      agreement_sent:          { icon: "✍️", label: "Agreement sent",     color: "text-violet-700 bg-violet-50" },
                      agreement_reminder_sent: { icon: "✍️", label: "Agreement reminder", color: "text-violet-700 bg-violet-50" },
                      agreement_signed:        { icon: "✅", label: "Agreement signed",   color: "text-emerald-700 bg-emerald-50" },
                      review_request_scheduled:{ icon: "⭐", label: ev.title || "Review request scheduled", color: "text-yellow-700 bg-yellow-50" },
                      review_request:          { icon: "⭐", label: "Review request sent", color: "text-yellow-700 bg-yellow-50" },
                    };
                    const meta = icons[ev.type] || { icon: "·", label: ev.title || ev.type, color: "text-gray-500 bg-gray-50" };
                    const who  = ev.recipient || ev.viewerEmail || ev.email;
                    const rawWhen = ev.timestamp || ev.changedAt;
                    // Tolerate Firestore Timestamps ({_seconds}) alongside ISO strings.
                    const whenDate = rawWhen?.toDate?.()
                      ?? (rawWhen?._seconds ? new Date(rawWhen._seconds * 1000) : new Date(rawWhen));
                    const when = rawWhen && !isNaN(whenDate?.getTime())
                      ? whenDate.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
                      : null;
                    const cat = catMeta[catOf(ev.type)];
                    return (
                      <div key={ev.id || `${ev.type}-${when}`} className="av-row">
                        <p className="av-when">{when || "—"}</p>
                        <div className="av-body min-w-0 flex items-start gap-3">
                          <span className={`mt-0.5 w-6 h-6 rounded-full flex items-center justify-center text-xs flex-shrink-0 ${meta.color}`}>
                            {meta.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            {/* break-words (not truncate) so long names/emails/refs wrap instead of clipping */}
                            <p className="text-sm font-medium text-[#0F172A] break-words">{scrubMoney(ev.title || meta.label)}</p>
                            {who && <p className="text-xs text-gray-500 break-words">{ev.viewerName ? `${ev.viewerName} · ` : ""}{who}{ev.channel ? ` · ${ev.channel}` : ""}</p>}
                            {/* Which team member performed the action (deliveries, sends). */}
                            {ev.actorName && (
                              <p className="text-xs text-gray-500 break-words">
                                by {ev.actorName}{ev.actorRole ? ` · ${ev.actorRole}` : ""}
                              </p>
                            )}
                            {ev.fileName && <p className="text-xs text-gray-500 break-words">{ev.fileName}</p>}
                            {ev.message && (
                              <details className="mt-1">
                                <summary className="text-xs text-[#287db8] cursor-pointer select-none">View details</summary>
                                <pre className="text-xs text-gray-600 whitespace-pre-wrap break-words mt-1 bg-gray-50 rounded-lg p-2 border border-gray-100 overflow-x-auto">{scrubMoney(ev.message)}</pre>
                              </details>
                            )}
                          </div>
                        </div>
                        <span className={`av-cat ${cat.cls}`}>{cat.label}</span>
                        <div className="av-actions">
                          {/* Copy link only for eligible rows that carry a real
                              event-specific link; the token is copied to the
                              clipboard and never rendered into the DOM. */}
                          {ev.link && (
                            <button onClick={() => { navigator.clipboard.writeText(ev.link); toast("Link copied."); }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#287db8] hover:underline">
                              <svg width="11" height="11" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>
                              Copy link
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {matched.length > shown.length && (
                    <div className="pt-4 text-center">
                      <button onClick={() => setActLimit((n) => n + 25)}
                        className="text-xs font-semibold px-4 py-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors">
                        Show more ({matched.length - shown.length} older)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
              );
            })()}
          </div>
        )}
        {/* ── REVISIONS TAB ────────────────────────────────────────────────── */}
        {tab === "revisions" && (
          <div className="w-full min-w-0">
            {(() => {
              // Counts per status from the full set (loadRevisions returns all
              // revisions; the active filter is applied client-side below), so
              // every chip shows a live count regardless of which filter is on.
              const all = Array.isArray(revisions) ? revisions : [];
              const counts = {
                all: all.length,
                pending: all.filter((r) => r.status === "pending").length,
                acknowledged: all.filter((r) => r.status === "acknowledged").length,
                resolved: all.filter((r) => r.status === "resolved").length,
              };
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                  <p className="text-xs text-gray-400">Agent revision requests for this listing.</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[["all","All"],["pending","Pending"],["acknowledged","In Progress"],["resolved","Resolved"]].map(([val, label]) => (
                      <button key={val} onClick={() => setRevFilter(val)}
                        aria-pressed={revFilter === val}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                          revFilter === val ? "bg-[#287db8] text-white" : "bg-gray-100 text-gray-500 hover:bg-gray-200"
                        }`}>
                        {label}
                        <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold ${
                          revFilter === val ? "bg-white/25 text-white" : "bg-white text-gray-500"
                        }`}>{counts[val] ?? 0}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            {revisionsLoading || revisions === null ? (
              <div className="flex items-center justify-center h-48">
                <div className="w-5 h-5 border-2 border-[#287db8]/30 border-t-[#287db8] rounded-full animate-spin" />
              </div>
            ) : (() => {
              const filtered = revisions.filter((r) => revFilter === "all" || r.status === revFilter);
              return filtered.length === 0 ? (
                <div className="card px-5 py-6 flex items-center gap-3 text-left">
                  <span className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0 text-gray-400">
                    <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-500">{revFilter === "all" ? "No revision requests" : `No ${revFilter === "acknowledged" ? "in-progress" : revFilter} requests`}</p>
                    <p className="text-xs text-gray-400 mt-0.5">Agent revision requests for this listing will appear here.</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {filtered.map((r) => {
                    const STATUS_CLS = {
                      pending:      "bg-amber-100 text-amber-700",
                      acknowledged: "bg-blue-100 text-blue-700",
                      resolved:     "bg-emerald-100 text-emerald-700",
                    };
                    const statusCls = STATUS_CLS[r.status] || "bg-gray-100 text-gray-600";
                    const isOpen = revExpanded === r.id;
                    return (
                      <div key={r.id} className="card overflow-hidden">
                        <button
                          onClick={() => setRevExpanded(isOpen ? null : r.id)}
                          className="w-full flex items-start gap-3 p-5 text-left hover:bg-gray-50 transition-colors">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${statusCls}`}>
                                {r.status === "acknowledged" ? "In Progress" : r.status.charAt(0).toUpperCase() + r.status.slice(1)}
                              </span>
                              <span className="text-xs text-gray-400">
                                {r.requestedAt ? new Date(r.requestedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""}
                              </span>
                            </div>
                            <p className="font-semibold text-gray-900 text-sm">{r.agentName || r.agentEmail}</p>
                            <p className="text-xs text-gray-400">{r.agentEmail}</p>
                            <p className="text-sm text-gray-700 mt-1.5 line-clamp-2">{r.message}</p>
                          </div>
                          <svg className={`w-4 h-4 text-gray-400 flex-shrink-0 mt-1 transition-transform ${isOpen ? "rotate-180" : ""}`}
                            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                          </svg>
                        </button>
                        {isOpen && (
                          <div className="border-t border-gray-100 px-5 pb-5 pt-4 space-y-4">
                            <div>
                              <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">Request</p>
                              <p className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">{r.message}</p>
                            </div>
                            {r.mediaItems?.length > 0 && (() => {
                              const items = r.mediaItems.map((m) => ({ url: m.url || m, name: m.name || "" }));
                              return (
                                <div>
                                  <p className="text-xs text-gray-400 uppercase tracking-wide mb-2">Flagged Photos ({items.length})</p>
                                  <div className="flex flex-wrap gap-2">
                                    {items.map((m, i) => (
                                      <button key={i} type="button" onClick={() => setLightbox({ items, index: i })}
                                        className="relative w-20 h-20 rounded-lg overflow-hidden border border-gray-200 hover:border-[#287db8] transition-colors group"
                                        title={m.name || `Photo ${i + 1}`}>
                                        {m.url ? <img src={m.url} alt={m.name} className="w-full h-full object-cover" />
                                               : <span className="w-full h-full flex items-center justify-center text-[10px] text-gray-400">Photo {i + 1}</span>}
                                        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })()}
                            <div>
                              <p className="text-xs text-gray-400 uppercase tracking-wide mb-1.5">Notes (internal)</p>
                              <textarea rows={2}
                                value={revNotes[r.id] ?? r.adminNotes ?? ""}
                                onChange={(e) => setRevNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                                className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#287db8]/30 resize-none"
                                placeholder="Internal notes (not visible to agent)…" />
                            </div>
                            <div className="flex gap-2 flex-wrap">
                              {r.status === "pending" && (
                                <button onClick={() => updateRevisionStatus(r.id, "acknowledged")} disabled={revSaving === r.id}
                                  className="text-sm font-medium px-4 py-2 rounded-lg border border-[#287db8] text-[#287db8] hover:bg-[#EEF5FC] transition-colors disabled:opacity-50">
                                  {revSaving === r.id ? "Saving…" : "Acknowledge"}
                                </button>
                              )}
                              {r.status !== "resolved" && (
                                <button onClick={() => updateRevisionStatus(r.id, "resolved")} disabled={revSaving === r.id}
                                  className="text-sm font-medium px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50">
                                  {revSaving === r.id ? "Saving…" : "Mark Resolved"}
                                </button>
                              )}
                              {r.status === "resolved" && r.resolvedAt && (
                                <p className="text-xs text-gray-400 self-center">
                                  Resolved {new Date(r.resolvedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}

      </div>{/* end main px-7 content area */}

      {/* Flagged-media lightbox */}
      {lightbox && (() => {
        const { items, index } = lightbox;
        const cur = items[index];
        const go = (d) => setLightbox((lb) => ({ ...lb, index: (lb.index + d + items.length) % items.length }));
        return (
          <div className="fixed inset-0 z-[80] flex items-center justify-center" style={{ background: "rgba(0,0,0,0.85)" }} onClick={() => setLightbox(null)}>
            <button onClick={() => setLightbox(null)} className="absolute top-4 right-5 text-white/70 hover:text-white text-3xl leading-none">×</button>
            {items.length > 1 && (
              <>
                <button onClick={(e) => { e.stopPropagation(); go(-1); }} className="absolute left-4 text-white/70 hover:text-white text-4xl px-3">‹</button>
                <button onClick={(e) => { e.stopPropagation(); go(1); }} className="absolute right-4 text-white/70 hover:text-white text-4xl px-3">›</button>
              </>
            )}
            <div className="max-w-[90vw] max-h-[88vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
              {cur?.url
                ? <img src={cur.url} alt={cur.name} className="max-w-[90vw] max-h-[80vh] object-contain rounded-lg" />
                : <div className="text-white/60">Image unavailable</div>}
              <p className="text-white/80 text-sm">{cur?.name || `Photo ${index + 1}`}{items.length > 1 ? ` · ${index + 1} of ${items.length}` : ""}</p>
            </div>
          </div>
        );
      })()}

      {/* Deliver modal */}
      {showDeliver && (
        <div className="modal-backdrop">
          <div className="absolute inset-0" onClick={() => setShowDeliver(false)} />
          <div className="modal-card relative w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 flex items-center justify-between sticky top-0 bg-white z-10" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <h2 className="font-semibold text-[#0F172A] text-base">{isDelivered ? "Re-Deliver Gallery" : "Deliver Gallery"}</h2>
              <button onClick={() => setShowDeliver(false)} className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
            </div>
            <div className="p-6 space-y-4">
              {(() => {
                // Every agent on the listing (primary client + co-listing agents),
                // deduped — used to suggest recipients as the sender types.
                const seen = new Set();
                const agents = [];
                const push = (name, email) => {
                  const e = String(email || "").toLowerCase().trim();
                  if (!e || seen.has(e)) return;
                  seen.add(e); agents.push({ name: String(name || "").trim(), email: e });
                };
                push(booking.clientName, booking.clientEmail);
                for (const a of (booking.additionalClients || [])) push(a?.name, a?.email);

                // The recipient field is comma-separated; autocomplete the token
                // currently being typed (the part after the last comma) and hide
                // agents already present in the field.
                const parts = emailTo.split(",");
                const curToken = (parts[parts.length - 1] || "").trim().toLowerCase();
                const already = new Set(parts.slice(0, -1).map((s) => s.trim().toLowerCase()).filter(Boolean));
                const matches = agents
                  .filter((a) => !already.has(a.email))
                  .filter((a) => !curToken || a.email.includes(curToken) || a.name.toLowerCase().includes(curToken))
                  .slice(0, 6);
                const showMenu = toSuggestOpen && matches.length > 0;
                const pick = (a) => {
                  const p = emailTo.split(",");
                  p[p.length - 1] = a.email;
                  const next = p.map((s) => s.trim()).filter(Boolean);
                  setEmailTo(next.join(", ") + ", ");
                  setToSuggestOpen(false);
                };
                return (
                  <div className="relative">
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">To</label>
                    <input type="text" value={emailTo}
                      onChange={(e) => { setEmailTo(e.target.value); setToSuggestOpen(true); setToSuggestHl(0); }}
                      onFocus={() => setToSuggestOpen(true)}
                      onKeyDown={(e) => {
                        if (showMenu && e.key === "ArrowDown") { e.preventDefault(); setToSuggestHl((h) => (h + 1) % matches.length); return; }
                        if (showMenu && e.key === "ArrowUp")   { e.preventDefault(); setToSuggestHl((h) => (h - 1 + matches.length) % matches.length); return; }
                        if (showMenu && (e.key === "Enter" || e.key === "Tab") && matches[toSuggestHl]) { e.preventDefault(); pick(matches[toSuggestHl]); return; }
                        if (e.key === "Escape") setToSuggestOpen(false);
                      }}
                      onBlur={() => { toBlurTimer.current = setTimeout(() => setToSuggestOpen(false), 150); }}
                      placeholder="client@email.com"
                      className="input-field w-full" />
                    {showMenu && (
                      <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden max-h-56 overflow-y-auto"
                        onMouseDown={() => { if (toBlurTimer.current) clearTimeout(toBlurTimer.current); }}>
                        {matches.map((a, i) => (
                          <button key={a.email} type="button"
                            onMouseEnter={() => setToSuggestHl(i)}
                            onClick={() => pick(a)}
                            className={`w-full text-left px-3 py-2 flex flex-col ${i === toSuggestHl ? "bg-[#287db8]/10" : "hover:bg-gray-50"}`}>
                            {a.name ? <span className="text-sm font-medium text-gray-800 leading-tight">{a.name}</span> : null}
                            <span className={`text-xs ${a.name ? "text-gray-500" : "text-gray-800"}`}>{a.email}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-gray-400 mt-1">Separate multiple recipients with commas.</p>
                  </div>
                );
              })()}
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Subject</label>
                <input type="text" value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  className="input-field w-full" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                  Personal note (optional)
                </label>
                <textarea value={emailNote}
                  onChange={(e) => setEmailNote(e.target.value)}
                  rows={3}
                  placeholder="Great shoot today! Let me know if you need anything adjusted."
                  className="input-field w-full resize-none" />
              </div>

              {/* When to send */}
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">When to Send</label>
                <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm">
                  {[["now", "Send Now"], ["later", "Schedule"]].map(([val, label]) => (
                    <button key={val} type="button" onClick={() => setDeliveryMode(val)}
                      className={`flex-1 py-2 font-medium transition-colors ${
                        deliveryMode === val ? "bg-[#287db8] text-white" : "bg-white text-gray-500 hover:bg-gray-50"
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>
                {deliveryMode === "later" && (
                  <div className="mt-3">
                    <button type="button" onClick={() => setShowDeliverDtPicker(true)}
                      className="input-field w-full text-left flex items-center gap-2">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-gray-400 flex-shrink-0">
                        <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
                      </svg>
                      <span className={deliverDate ? "text-[#0F172A] text-sm" : "text-gray-400 text-sm"}>
                        {deliverDate
                          ? `${new Date(deliverDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}${deliverTime ? ` · ${valToLabel(deliverTime)}` : ""}`
                          : "Pick date & time"}
                      </span>
                    </button>
                    <p className="text-xs text-gray-400 mt-1">Email delivers automatically at this time. You can cancel it before then.</p>
                  </div>
                )}
              </div>

              {/* Preview */}
              {deliveryMode === "now" && (
                <div className="bg-gray-50 rounded-xl p-4 text-sm text-gray-600 space-y-2">
                  <p className="font-medium text-gray-700 text-xs uppercase tracking-wide mb-2">Preview</p>
                  <p>Hi {booking.clientName?.split(" ")[0] || "there"},</p>
                  {emailNote && <p className="italic text-gray-500">{emailNote}</p>}
                  <p>Your media for <strong>{address}</strong> is ready to view and download.</p>
                  <p className="text-[#287db8] underline text-xs">[ View Gallery → ]</p>
                </div>
              )}

              {/* Mark fulfilled — on an immediate send, let the studio close the
                  order out in the same step. Checked by default. */}
              {deliveryMode === "now" && wfStatus !== "fulfilled" && (
                <label className="flex items-start gap-2.5 cursor-pointer select-none rounded-xl border border-gray-200 px-3.5 py-3">
                  <input type="checkbox" checked={markFulfilled}
                    onChange={(e) => setMarkFulfilled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[#287db8]" />
                  <span className="text-sm text-gray-700">
                    Mark this order as <strong>fulfilled</strong>
                    <span className="block text-xs text-gray-400 mt-0.5">Closes the listing out as done. Leave unchecked if there's still work to finish.</span>
                  </span>
                </label>
              )}
            </div>
            <div className="px-6 pb-2">
              <div className="flex gap-2.5 px-3.5 py-3 rounded-[10px]" style={{ background: "#EFF6FF", border: "1px solid #BFDBFE" }}>
                <span className="font-bold flex-shrink-0" style={{ color: "#1D4ED8" }}>ⓘ</span>
                <p className="text-xs leading-relaxed" style={{ color: "#1D4ED8", margin: 0 }}>
                  Delivering unlocks downloads and emails the client.
                  {balanceDue && booking.remainingBalance > 0 && ` Outstanding balance of ${formatCurrency(booking.remainingBalance, currency, locale)} will be requested at the same time.`}
                </p>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-3 sticky bottom-0 bg-white">
              <button onClick={() => setShowDeliver(false)} className="btn-outline px-4 py-2 text-sm">Cancel</button>
              <button
                onClick={deliverGallery}
                disabled={delivering || !emailTo.trim() || (deliveryMode === "later" && !scheduledAt)}
                className="btn-primary px-6 py-2 text-sm">
                {delivering
                  ? (deliveryMode === "later" ? "Scheduling…" : "Sending…")
                  : deliveryMode === "later"
                    ? "Schedule Delivery →"
                    : isDelivered ? "Re-Deliver →" : "Deliver →"}
              </button>
            </div>
          </div>
          {showDeliverDtPicker && (
            <DateTimePicker
              date={deliverDate}
              time={deliverTime}
              onConfirm={(d, t) => {
                setDeliverDate(d);
                setDeliverTime(t);
                // Store as a local "YYYY-MM-DDTHH:MM" string; deliverGallery
                // converts to UTC with new Date(...).toISOString(). Defaults to
                // noon when no time is chosen. This picker allows any near-future
                // time (e.g. 5 minutes out) — the handler blocks only past times.
                setScheduledAt(d ? `${d}T${t || "12:00"}` : "");
                setShowDeliverDtPicker(false);
              }}
              onClose={() => setShowDeliverDtPicker(false)}
            />
          )}
        </div>
      )}

      {showReschedModal && (() => {
        const isAdd = reschedApptIdx === "add";
        const isAdditional = reschedApptIdx !== null && !isAdd;
        // Adding an appointment when the booking has no shoot date yet sets the
        // PRIMARY appointment (Appt 1 / shoot date) rather than a secondary one —
        // otherwise the overview keeps reading "Shoot date: Not set" even after
        // the user picks a time.
        const isAddPrimary = isAdd && !booking.shootDate;
        // Any path that sets the primary appointment for the first time (via the
        // "Set date" row button / "Set new date" action, or "+ Set appointment")
        // reads as "Set", not "Reschedule" — and has no current date to show.
        const isSettingPrimary = isAddPrimary || (!isAdd && !isAdditional && !booking.shootDate);
        const cancCfg = catalog?.bookingConfig?.cancellation;
        const reschedEnabled  = cancCfg?.rescheduleEnabled;
        const reschedPct      = cancCfg?.reschedulePercent    || 0;
        const reschedWindowHrs = cancCfg?.rescheduleWindowHrs || 0;
        const currentShootDate = booking.shootDate?.split?.("T")?.[0];
        let fee = 0;
        if (!isAdditional && !isAdd && reschedEnabled && reschedPct > 0 && reschedWindowHrs > 0 && currentShootDate) {
          const shootDt    = new Date(`${currentShootDate}T${booking.shootTime || "12:00:00"}`);
          const hoursUntil = (shootDt - new Date()) / (1000 * 60 * 60);
          if (hoursUntil >= 0 && hoursUntil <= reschedWindowHrs) {
            fee = Math.round((booking.totalPrice || 0) * reschedPct) / 100;
          }
        }
        const currentAppt = isAdditional ? (booking.additionalAppointments || [])[reschedApptIdx] : null;
        const currentLabel = isAdditional
          ? (currentAppt?.date ? new Date(currentAppt.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "TBD") + (currentAppt?.time ? ` · ${valToLabel(currentAppt.time)}` : "")
          : `${shootDateDisplay}${booking.shootTime ? ` · ${valToLabel(booking.shootTime)}` : ""}`;
        const newDateLabel = reschedDate
          ? `${new Date(reschedDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}${reschedTime ? ` · ${valToLabel(reschedTime)}` : ""}`
          : null;
        return (
          <>
            <div className="modal-backdrop" style={{ zIndex: 60 }} onClick={() => { setShowReschedModal(false); setShowReschedDtPicker(false); }}>
              <div className="modal-card w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-base font-semibold text-[#0F172A]">
                    {isSettingPrimary ? "Set Appointment" : isAdd ? "Add Appointment" : isAdditional ? `Reschedule Appointment ${reschedApptIdx + 2}` : "Reschedule Appointment"}
                  </h3>
                  <button type="button" onClick={() => setShowReschedModal(false)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">✕</button>
                </div>
                {!isAdd && !isSettingPrimary && (
                  <div className="mb-3 p-3 bg-gray-50 rounded-xl">
                    <p className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">Current Date & Time</p>
                    <p className="text-sm font-medium text-[#0F172A]">{currentLabel}</p>
                  </div>
                )}
                <button type="button" onClick={() => setShowReschedDtPicker(true)}
                  className="input-field w-full text-left flex items-center gap-2 mb-3">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-gray-400 flex-shrink-0">
                    <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
                  </svg>
                  <span className={newDateLabel ? "text-[#0F172A] text-sm" : "text-gray-400 text-sm"}>
                    {newDateLabel || "Pick new date & time"}
                  </span>
                </button>
                {fee > 0 && (
                  <div className={`mb-3 p-3 rounded-xl border ${waiveReschedFee ? "bg-gray-50 border-gray-200" : "bg-amber-50 border-amber-200"}`}>
                    <p className={`text-[10px] font-semibold uppercase tracking-wide mb-0.5 ${waiveReschedFee ? "text-gray-400" : "text-amber-700"}`}>Late-reschedule fee</p>
                    <p className={`text-xl font-bold ${waiveReschedFee ? "text-gray-400 line-through" : "text-amber-700"}`}>{formatCurrency(fee, currency, locale)}</p>
                    <p className={`text-[10px] mt-0.5 ${waiveReschedFee ? "text-gray-400" : "text-amber-600"}`}>{reschedPct}% of booking total — within {reschedWindowHrs}hr window</p>
                    <p className={`text-[11px] mt-1.5 font-medium ${waiveReschedFee ? "text-gray-500" : "text-amber-800"}`}>
                      {waiveReschedFee
                        ? "Fee waived — the customer will NOT be charged."
                        : `This fee will be added to the customer's balance${notifyResched ? " and included in their reschedule email" : ""}.`}
                    </p>
                    <label className="flex items-center gap-2 mt-2 pt-2 border-t border-amber-200/60 cursor-pointer">
                      <input type="checkbox" checked={waiveReschedFee} onChange={(e) => setWaiveReschedFee(e.target.checked)} />
                      <span className="text-xs font-medium text-[#0F172A]">Waive this fee (courtesy — don&apos;t charge)</span>
                    </label>
                  </div>
                )}
                <label className="flex items-start gap-2 mb-3 cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={notifyResched} onChange={(e) => setNotifyResched(e.target.checked)} />
                  <span className="text-xs text-[#0F172A]">Notify the customer/agent{(isAdd || isAdditional) ? " & photographer" : ""} of the {isSettingPrimary || isAdd ? "scheduled" : "new"} date &amp; time
                    <span className="block text-[11px] text-gray-400">Sends the email{/* SMS if enabled */} so their calendar stays up to date. Uncheck to {isAdd ? "add" : "reschedule"} quietly.</span>
                  </span>
                </label>
                <div className="flex gap-2 mt-1">
                  <button type="button" onClick={() => setShowReschedModal(false)}
                    className="btn-outline flex-1 py-2 text-sm">Cancel</button>
                  <button type="button"
                    disabled={!reschedDate || saving}
                    onClick={async () => {
                      // Secondary appointments (add / reschedule an Appt 2+) are
                      // notified server-side by the booking PATCH itself, which
                      // emails the photographer AND agents a per-appointment
                      // invite. The primary paths below instead use the dedicated
                      // notify-reschedule endpoint. `isSecondary` picks the lane.
                      const isSecondary = (isAdd && !isAddPrimary) || isAdditional;
                      if (isAddPrimary) {
                        // First appointment on this booking → set the primary shoot
                        // date so the overview reflects it (Appt 1), instead of
                        // appending a secondary appointment and leaving Appt 1 unset.
                        const fields = { shootDate: reschedDate, shootTime: reschedTime };
                        if (booking.workflowStatus === "postponed") fields.workflowStatus = "booked";
                        await patchBooking(fields);
                      } else if (isAdd) {
                        const updated = [...(booking.additionalAppointments || []), { date: reschedDate, time: reschedTime }];
                        await patchBooking({ additionalAppointments: updated, notifyAppointment: notifyResched });
                      } else if (isAdditional) {
                        const updated = (booking.additionalAppointments || []).map((a, i) =>
                          i === reschedApptIdx ? { ...a, date: reschedDate, time: reschedTime } : a
                        );
                        await patchBooking({ additionalAppointments: updated, notifyAppointment: notifyResched });
                      } else {
                        const fields = { shootDate: reschedDate, shootTime: reschedTime };
                        // Setting a date on a postponed shoot un-postpones it.
                        if (booking.workflowStatus === "postponed") fields.workflowStatus = "booked";
                        // Waived fees are not charged; record that it was waived.
                        if (fee > 0 && !waiveReschedFee) fields.rescheduleFee = fee;
                        else if (fee > 0 && waiveReschedFee) { fields.rescheduleFee = 0; fields.rescheduleFeeWaived = true; }
                        await patchBooking(fields);
                      }
                      // Keep the client's calendar current: push the updated event
                      // to the tenant's Google Calendar and notify the customer.
                      const feeCharged = !isAdditional && fee > 0 && !waiveReschedFee;
                      const feeMsg = feeCharged ? ` $${fee.toLocaleString()} late fee added to balance.` : "";
                      // Push to the photographer's Google Calendar and surface
                      // a hint if it couldn't (e.g. Google not connected).
                      let gcalWarn = "";
                      try {
                        const token = await auth.currentUser?.getIdToken();
                        const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
                        const gr = await fetch(`/api/dashboard/bookings/${id}/push-gcal`, { method: "POST", headers: h });
                        if (!gr.ok) {
                          const gd = await gr.json().catch(() => ({}));
                          if (/not connected/i.test(gd.error || "")) gcalWarn = " (Connect Google Calendar to auto-add events.)";
                        }
                      } catch {}
                      if (notifyResched && isSecondary) {
                        // Secondary appointment: the PATCH already emailed everyone
                        // a per-appointment invite — just confirm to the user.
                        toast(`${isAdd ? "Appointment added" : "Appointment rescheduled"} — customer, agents & photographer notified.${gcalWarn}`);
                      } else if (notifyResched) {
                        try {
                          const token = await auth.currentUser?.getIdToken();
                          const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
                          const r = await fetch(`/api/dashboard/bookings/${id}/notify-reschedule`, { method: "POST", headers: h, body: JSON.stringify({ initial: isSettingPrimary }) });
                          if (r.ok) toast(`Customer notified of the ${isSettingPrimary ? "scheduled" : "new"} date & time.${feeMsg}${gcalWarn}`); else toast("Saved (notification could not be sent).", "error");
                        } catch { toast("Rescheduled (notification could not be sent).", "error"); }
                      } else {
                        toast(`${isSettingPrimary ? "Appointment set." : isAdd ? "Appointment added." : "Rescheduled."}${feeMsg}${gcalWarn}`);
                      }
                      setShowReschedModal(false);
                      setWaiveReschedFee(false);
                      setNotifyResched(true);
                    }}
                    className="btn-primary flex-1 py-2 text-sm">
                    {saving ? "Saving…" : isSettingPrimary ? "Set Appointment" : isAdd ? "Add Appointment" : "Confirm Reschedule"}
                  </button>
                </div>
              </div>
            </div>
            {showReschedDtPicker && (
              <DateTimePicker
                date={reschedDate}
                time={reschedTime}
                onConfirm={(d, t) => { setReschedDate(d); setReschedTime(t); setShowReschedDtPicker(false); }}
                onClose={() => setShowReschedDtPicker(false)}
              />
            )}
          </>
        );
      })()}
    </div>
  );
}
