"use client";

import { useEffect, useState, useRef } from "react";
import { auth } from "@/lib/firebase";
import { useDashboardPermissions } from "@/lib/dashboardPermissions";
import BenefitIcon, { BENEFIT_ICONS } from "@/components/booking/BenefitIcon";

/**
 * Booking Forms — tailored public booking flows.
 *
 * Deliberately distinct from the Product Catalog: the catalog is a records list
 * with per-type accents, while Booking Forms use a KyoriaOS-blue "flow" identity
 * and the editor is organized as the real customer booking journey (a vertical
 * timeline: Details → Property → Services → Questions → Schedule → Checkout →
 * Share), not a tabbed record editor. Because the whole journey lives in one
 * scrolling form, unsaved edits persist as the user moves between stages.
 *
 * Global/account-wide preferences stay in Settings. The client-portal
 * "Book New Shoot" form selector lives ONLY in Settings → Client Portal &
 * Delivery and is intentionally not duplicated here.
 */

const ACCENT = "#3486cf"; // KyoriaOS blue — the Booking Forms identity
const ACCENT_SOFT = "rgba(52,134,207,0.10)";

// ── Shared field styles ─────────────────────────────────────────────────────
const labelStyle = { fontSize: 12, fontWeight: 600, color: "#0F172A", display: "block", marginBottom: 6 };
const inputStyle = {
  width: "100%", minHeight: 44, padding: "10px 12px", fontSize: 16,
  border: "1px solid #E9ECF0", borderRadius: 10, outline: "none",
  background: "#fff", color: "#0F172A", fontFamily: "inherit", boxSizing: "border-box",
};
function focusIn(e) { e.target.style.borderColor = ACCENT; e.target.style.boxShadow = `0 0 0 3px ${ACCENT_SOFT}`; }
function focusOut(e) { e.target.style.borderColor = "#E9ECF0"; e.target.style.boxShadow = "none"; }

const FIELD_TYPES = [
  { value: "text", label: "Short text" },
  { value: "textarea", label: "Long text" },
  { value: "select", label: "Dropdown" },
  { value: "number", label: "Number" },
  { value: "checkbox", label: "Checkbox" },
  { value: "phone", label: "Phone" },
  { value: "email", label: "Email" },
];

function newId() { return Math.random().toString(36).slice(2, 10); }

// ── Toggle switch ─────────────────────────────────────────────────────────────
function Toggle({ on, onChange, disabled }) {
  return (
    <button type="button" disabled={disabled} onClick={() => !disabled && onChange(!on)}
      aria-pressed={on}
      style={{
        width: 42, height: 24, borderRadius: 99, border: "none", padding: 0, cursor: disabled ? "not-allowed" : "pointer",
        background: on ? ACCENT : "#D1D5DB", position: "relative", transition: "background 0.15s", flexShrink: 0, opacity: disabled ? 0.5 : 1,
      }}>
      <span style={{
        position: "absolute", top: 2, left: on ? 20 : 2, width: 20, height: 20, borderRadius: "50%",
        background: "#fff", transition: "left 0.15s", boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
      }} />
    </button>
  );
}

// A single settings row inside a stage body.
function Row({ label, hint, children }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "11px 0", borderBottom: "1px solid #F3F4F6" }}>
      <div style={{ minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 500, color: "#0F172A" }}>{label}</p>
        {hint && <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9CA3AF" }}>{hint}</p>}
      </div>
      {children}
    </div>
  );
}

// Inherit-vs-override control for a single boolean that defaults to the account
// setting. value: null = inherit (show the account default inline), true/false =
// explicit per-form override. Switching back to "Account default" clears to null
// so the form always tracks the account value until deliberately customized.
function InheritField({ label, hint, value, onChange, globalVal }) {
  const custom = value != null;
  return (
    <div style={{ padding: "11px 0", borderBottom: "1px solid #F3F4F6" }}>
      <div style={{ minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 500, color: "#0F172A" }}>{label}</p>
        {hint && <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9CA3AF" }}>{hint}</p>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 9, flexWrap: "wrap" }}>
        <Seg value={custom ? "custom" : "inherit"}
          onChange={(m) => onChange(m === "inherit" ? null : !!globalVal)}
          options={[{ value: "inherit", label: "Account default" }, { value: "custom", label: "Customize" }]} />
        {custom
          ? <Toggle on={value === true} onChange={(v) => onChange(v)} />
          : <span style={{ fontSize: 12, color: "#9CA3AF" }}>Inherited: <strong style={{ color: "#6B7280" }}>{globalVal ? "On" : "Off"}</strong></span>}
      </div>
    </div>
  );
}

// ── Journey stage shell ───────────────────────────────────────────────────────
// A numbered step in the booking journey. Optional stages expose a header toggle
// and collapse their body when switched off.
function Stage({ n, last, title, desc, badge, optional, enabled = true, onToggle, children }) {
  return (
    <div style={{ display: "flex", gap: 14, alignItems: "stretch" }}>
      {/* Rail */}
      <div className="hidden sm:flex" style={{ flexDirection: "column", alignItems: "center", width: 30, flexShrink: 0 }}>
        <div style={{
          width: 30, height: 30, borderRadius: "50%", flexShrink: 0,
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 13, fontWeight: 700,
          background: enabled ? ACCENT : "#E5E7EB", color: enabled ? "#fff" : "#9CA3AF",
        }}>{n}</div>
        {!last && <div style={{ flex: 1, width: 2, background: "#EEF0F4", marginTop: 4 }} />}
      </div>
      {/* Card */}
      <div style={{
        flex: 1, minWidth: 0, marginBottom: 14,
        border: "1px solid #E9ECF0", borderRadius: 14, background: "#fff", overflow: "hidden",
      }}>
        <div style={{ padding: "14px 16px", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, borderBottom: enabled ? "1px solid #F3F4F6" : "none" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="sm:hidden" style={{
                width: 22, height: 22, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
                fontSize: 11, fontWeight: 700, background: enabled ? ACCENT : "#E5E7EB", color: enabled ? "#fff" : "#9CA3AF", flexShrink: 0,
              }}>{n}</span>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "#0F172A" }}>{title}</h3>
              {badge && <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.03em", textTransform: "uppercase", padding: "2px 7px", borderRadius: 99, background: ACCENT_SOFT, color: ACCENT }}>{badge}</span>}
              {optional && <span style={{ fontSize: 11, color: "#9CA3AF" }}>{enabled ? "" : "· off"}</span>}
            </div>
            {desc && <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "#6B7280", lineHeight: 1.45 }}>{desc}</p>}
          </div>
          {optional && <div style={{ flexShrink: 0, paddingTop: 2 }}><Toggle on={enabled} onChange={onToggle} /></div>}
        </div>
        {enabled && <div style={{ padding: "14px 16px" }}>{children}</div>}
      </div>
    </div>
  );
}

// Choice-card group (used for agreement + payment modes).
function ChoiceGroup({ options, value, onChange, cols = 2 }) {
  return (
    <div className={`grid grid-cols-1 ${cols === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"} gap-2`}>
      {options.map(opt => {
        const on = value === opt.value;
        return (
          <button key={opt.value} type="button" onClick={() => onChange(opt.value)}
            style={{
              padding: "11px 12px", borderRadius: 10, textAlign: "left", cursor: "pointer", minHeight: 44,
              border: on ? `1.5px solid ${ACCENT}` : "1.5px solid #E9ECF0", background: on ? ACCENT_SOFT : "#fff",
            }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: on ? "#0F172A" : "#6B7280" }}>{opt.label}</p>
            <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "#9CA3AF" }}>{opt.desc}</p>
          </button>
        );
      })}
    </div>
  );
}

// Icon chooser for a benefit row — a current-icon swatch that opens a grid popover.
function IconPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    function onDoc(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-label="Choose icon"
        style={{ width: 44, height: 44, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", color: ACCENT }}>
        <BenefitIcon icon={value} size={22} />
      </button>
      {open && (
        <div style={{ position: "absolute", zIndex: 30, top: 48, left: 0, width: 232, padding: 8, background: "#fff", border: "1px solid #E9ECF0", borderRadius: 12, boxShadow: "0 12px 32px rgba(15,23,42,0.16)", display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 4 }}>
          {BENEFIT_ICONS.map(ic => {
            const on = ic.key === value;
            return (
              <button key={ic.key} type="button" title={ic.label} onClick={() => { onChange(ic.key); setOpen(false); }}
                style={{ height: 38, borderRadius: 8, border: on ? `1.5px solid ${ACCENT}` : "1px solid transparent", background: on ? ACCENT_SOFT : "transparent", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", color: on ? ACCENT : "#64748B" }}>
                <BenefitIcon icon={ic.key} size={20} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Form editor modal ─────────────────────────────────────────────────────────
function FormModal({ form, categories, tenantSlug, tenantConfig, origin, onSave, onClose }) {
  const [f, setF] = useState(() => ({
    id:           form?.id || null,
    name:         form?.name || "",
    slug:         form?.slug || "",
    active:       form?.active !== false,
    headline:     form?.headline || "",
    intro:        form?.intro || "",
    categoryKeys: Array.isArray(form?.categoryKeys) ? [...form.categoryKeys] : [],
    show:         { packages: true, services: true, addons: true, retainers: true, ...(form?.show || {}) },
    steps:        { addons: true, property: true, schedule: true, ...(form?.steps || {}) },
    propertyRequired: form?.propertyRequired !== false,
    requireSqft:  form?.requireSqft !== false,
    customFields: Array.isArray(form?.customFields) ? form.customFields.map(x => ({ ...x })) : [],
    agreement:    { mode: form?.agreement?.mode || "tenant", text: form?.agreement?.text || "" },
    payment:      { mode: form?.payment?.mode || "default", depositPercent: form?.payment?.depositPercent ?? 50 },
    // ── Per-form overrides (moved out of Global Settings) ───────────────────
    // Appearance is one object: mode "inherit" uses account storefront defaults;
    // "custom" applies the values below. The 3 merchandising flags ride along.
    appearance: (() => {
      const a = form?.appearance || {};
      return {
        mode:             a.mode === "custom" ? "custom" : "inherit",
        contentWidth:     a.contentWidth     ?? 1200,
        packageColumns:   a.packageColumns   ?? 2,
        serviceColumns:   a.serviceColumns   ?? 3,
        imageRatio:       a.imageRatio        || "16/9",
        imagePlacement:   a.imagePlacement    || "edge",
        grouping:         a.grouping          !== false,
        showDescriptions: a.showDescriptions  !== false,
        featuredBadges:   a.featuredBadges     !== false,
        stickySummary:    a.stickySummary      !== false,
        responsiveMobile: a.responsiveMobile   !== false,
        showSavings:       a.showSavings        !== false,
        showPackageImages: a.showPackageImages  !== false,
        servicesExpanded:  a.servicesExpanded   === true,
      };
    })(),
    // Tri-state: null = inherit account default, true/false = explicit override.
    enableApn:               form?.enableApn ?? null,
    requireServiceArea:      form?.requireServiceArea ?? null,
    requireScheduleApproval: form?.requireScheduleApproval ?? null,
    autoConvertToListing:    form?.autoConvertToListing ?? null,
    tipsEnabled:             form?.tipsEnabled ?? null,
    reassurance: {
      mode:  form?.reassurance?.mode === "custom" ? "custom" : "inherit",
      lines: Array.isArray(form?.reassurance?.lines) ? [...form.reassurance.lines] : [],
    },
    // Per-form Complimentary Benefits merchandising. Disabled by default; items
    // are kept even while disabled so re-enabling needs no re-entry.
    packageBenefits: {
      enabled:  form?.packageBenefits?.enabled === true,
      heading:  form?.packageBenefits?.heading || "",
      subtitle: form?.packageBenefits?.subtitle || "",
      items: Array.isArray(form?.packageBenefits?.items)
        ? form.packageBenefits.items.map(x => ({
            id: x?.id || newId(),
            icon: x?.icon || "sparkles",
            title: x?.title || "",
            description: x?.description || "",
          }))
        : [],
    },
  }));

  // Account-wide defaults shown inline as the inherited value.
  const tc = tenantConfig || {};
  const gSf = tc.storefront || {};
  const gEnableApn      = tc.enableApn === true;
  const gRequireZone    = tc.requireServiceArea === true;
  const gSchedApproval  = tc.requireScheduleApproval === true;
  const gAutoConvert    = tc.autoConvertToListing === true;
  const gTips           = tc.tipsEnabled === true;
  const gTrustBadges    = Array.isArray(tc.trustBadges) ? tc.trustBadges.filter(Boolean) : [];
  const setAppr = (patch) => setF(prev => ({ ...prev, appearance: { ...prev.appearance, ...patch } }));
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [benefitPreview, setBenefitPreview] = useState("desktop");
  const [dragBenefit, setDragBenefit] = useState(null);

  const set = (patch) => setF(prev => ({ ...prev, ...patch }));
  const setShow = (k, v) => setF(prev => ({ ...prev, show: { ...prev.show, [k]: v } }));
  const setStep = (k, v) => setF(prev => ({ ...prev, steps: { ...prev.steps, [k]: v } }));

  function toggleCategory(key) {
    setF(prev => ({
      ...prev,
      categoryKeys: prev.categoryKeys.includes(key)
        ? prev.categoryKeys.filter(x => x !== key)
        : [...prev.categoryKeys, key],
    }));
  }

  function addField() {
    setF(prev => ({ ...prev, customFields: [...prev.customFields, { id: newId(), label: "", type: "text", required: false, options: [] }] }));
  }
  function updateField(id, patch) {
    setF(prev => ({ ...prev, customFields: prev.customFields.map(x => x.id === id ? { ...x, ...patch } : x) }));
  }
  function removeField(id) {
    setF(prev => ({ ...prev, customFields: prev.customFields.filter(x => x.id !== id) }));
  }

  // ── Package-benefits editor helpers ───────────────────────────────────────
  const setBenefits = (patch) => setF(prev => ({ ...prev, packageBenefits: { ...prev.packageBenefits, ...patch } }));
  function addBenefit() {
    setF(prev => ({ ...prev, packageBenefits: { ...prev.packageBenefits, items: [...prev.packageBenefits.items, { id: newId(), icon: "sparkles", title: "", description: "" }] } }));
  }
  function updateBenefit(id, patch) {
    setF(prev => ({ ...prev, packageBenefits: { ...prev.packageBenefits, items: prev.packageBenefits.items.map(x => x.id === id ? { ...x, ...patch } : x) } }));
  }
  function removeBenefit(id) {
    setF(prev => ({ ...prev, packageBenefits: { ...prev.packageBenefits, items: prev.packageBenefits.items.filter(x => x.id !== id) } }));
  }
  function moveBenefit(from, to) {
    setF(prev => {
      const items = [...prev.packageBenefits.items];
      if (from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return prev;
      const [m] = items.splice(from, 1);
      items.splice(to, 0, m);
      return { ...prev, packageBenefits: { ...prev.packageBenefits, items } };
    });
  }

  // ── Reassurance-line helpers ───────────────────────────────────────────────
  const setReassurance = (patch) => setF(prev => ({ ...prev, reassurance: { ...prev.reassurance, ...patch } }));
  function addReassurance() { setReassurance({ lines: [...f.reassurance.lines, ""] }); }
  function updateReassurance(i, val) { setReassurance({ lines: f.reassurance.lines.map((x, n) => n === i ? val : x) }); }
  function removeReassurance(i) { setReassurance({ lines: f.reassurance.lines.filter((_, n) => n !== i) }); }

  async function handleSave() {
    if (!f.name.trim()) return;
    setSaving(true);
    const payload = {
      ...f,
      customFields: f.customFields
        .filter(x => x.label.trim())
        .map(x => ({
          id: x.id, label: x.label.trim(), type: x.type, required: !!x.required,
          options: x.type === "select" ? (x.options || []).filter(Boolean) : undefined,
        })),
    };
    await onSave(payload);
    setSaving(false);
  }

  // Share + embed are only meaningful once the form has a saved slug.
  const savedSlug = form?.slug;
  const shareUrl = savedSlug ? `${origin}/${tenantSlug || ""}/book/f/${savedSlug}` : "";
  const embedSnippet = savedSlug
    ? `<iframe\n  src="${shareUrl}?embed=1"\n  width="100%"\n  height="700"\n  style="border:none;border-radius:12px;box-shadow:0 2px 16px rgba(0,0,0,0.08);"\n  title="${(form?.name || "Book a Session").replace(/"/g, "&quot;")}"\n  allow="payment"\n></iframe>`
    : "";

  function copyShare() {
    navigator.clipboard?.writeText(shareUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => {});
  }
  function copyEmbed() {
    navigator.clipboard?.writeText(embedSnippet).then(() => { setCopiedEmbed(true); setTimeout(() => setCopiedEmbed(false), 1600); }).catch(() => {});
  }

  const shareBtn = { height: 36, padding: "0 12px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 12.5, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", textDecoration: "none" };

  return (
    <div className="fixed inset-0 z-[2000] flex items-stretch sm:items-start justify-center sm:p-4 sm:py-8 overflow-y-auto"
      style={{ background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)" }}>
      <div className="fixed inset-0" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-[640px] min-h-full sm:min-h-0 sm:rounded-[18px] flex flex-col"
        style={{ boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)" }}>
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-gray-100 sticky top-0 bg-white z-10 sm:rounded-t-[18px]"
          style={{ paddingTop: "max(0.875rem, env(safe-area-inset-top))" }}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold tracking-wide flex-shrink-0"
              style={{ background: ACCENT_SOFT, color: ACCENT }}>Booking form</span>
            <h2 className="font-semibold text-[#0F172A] text-[15px] sm:text-[16px] truncate">{form ? (f.name.trim() || "Edit form") : "New booking form"}</h2>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="text-gray-400 hover:text-gray-600 w-11 h-11 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg hover:bg-gray-100 text-2xl leading-none flex-shrink-0">×</button>
        </div>

        {/* Journey body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-5">
          {/* 1 — Form details */}
          <Stage n={1} title="Form details" badge={f.active ? "Live" : "Hidden"}
            desc="Name this flow and set the heading customers see on the first screen.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label style={labelStyle}>Form name</label>
                <input type="text" value={f.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Real Estate" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
              </div>
              <div>
                <label style={labelStyle}>URL slug <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(optional)</span></label>
                <input type="text" value={f.slug} onChange={e => set({ slug: e.target.value })} placeholder="auto from name" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={labelStyle}>Headline <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(first-screen heading override)</span></label>
              <input type="text" value={f.headline} onChange={e => set({ headline: e.target.value })} placeholder="Leave blank for default" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={labelStyle}>Intro <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(first-screen subtext override)</span></label>
              <textarea value={f.intro} onChange={e => set({ intro: e.target.value })} rows={2} placeholder="Leave blank for default" style={{ ...inputStyle, minHeight: 60, resize: "vertical" }} onFocus={focusIn} onBlur={focusOut} />
            </div>
            <Row label="Form is live" hint="Off keeps the link active for you but hidden from clients">
              <Toggle on={f.active} onChange={v => set({ active: v })} />
            </Row>
          </Stage>

          {/* 2 — Appearance */}
          <Stage n={2} title="Appearance" badge="Per form"
            desc="How this form’s storefront looks and merchandises. Inherit your account defaults or customize for this form.">
            <Seg value={f.appearance.mode}
              onChange={m => setAppr({ mode: m })}
              options={[{ value: "inherit", label: "Account default" }, { value: "custom", label: "Customize for this form" }]} />
            {f.appearance.mode === "inherit" ? (
              <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "#9CA3AF" }}>
                Using your account storefront defaults. Switch to “Customize” to override layout and merchandising for this form only.
              </p>
            ) : (
              <>
                <label style={{ ...labelStyle, marginTop: 16 }}>Layout</label>
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "#6B7280" }}>Content width</p>
                    <Seg value={String(f.appearance.contentWidth)}
                      onChange={v => setAppr({ contentWidth: v === "full" ? "full" : Number(v) })}
                      options={[{ value: "900", label: "Narrow" }, { value: "1200", label: "Default" }, { value: "1440", label: "Wide" }, { value: "full", label: "Full" }]} />
                  </div>
                  <div>
                    <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "#6B7280" }}>Package columns</p>
                    <Seg value={String(f.appearance.packageColumns)}
                      onChange={v => setAppr({ packageColumns: Number(v) })}
                      options={[{ value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }]} />
                  </div>
                  <div>
                    <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "#6B7280" }}>Service columns</p>
                    <Seg value={String(f.appearance.serviceColumns)}
                      onChange={v => setAppr({ serviceColumns: Number(v) })}
                      options={[{ value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }]} />
                  </div>
                  <div>
                    <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "#6B7280" }}>Image ratio</p>
                    <Seg value={f.appearance.imageRatio}
                      onChange={v => setAppr({ imageRatio: v })}
                      options={[{ value: "16/9", label: "16:9" }, { value: "4/3", label: "4:3" }, { value: "1/1", label: "1:1" }, { value: "21/9", label: "21:9" }]} />
                  </div>
                  <div>
                    <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "#6B7280" }}>Image placement</p>
                    <Seg value={f.appearance.imagePlacement}
                      onChange={v => setAppr({ imagePlacement: v })}
                      options={[{ value: "edge", label: "Edge to edge" }, { value: "inset", label: "Inset" }]} />
                  </div>
                </div>
                <label style={{ ...labelStyle, marginTop: 18 }}>Merchandising</label>
                <Row label="Group services by category"><Toggle on={f.appearance.grouping} onChange={v => setAppr({ grouping: v })} /></Row>
                <Row label="Show product descriptions"><Toggle on={f.appearance.showDescriptions} onChange={v => setAppr({ showDescriptions: v })} /></Row>
                <Row label="Show featured badges"><Toggle on={f.appearance.featuredBadges} onChange={v => setAppr({ featuredBadges: v })} /></Row>
                <Row label="Sticky order summary"><Toggle on={f.appearance.stickySummary} onChange={v => setAppr({ stickySummary: v })} /></Row>
                <Row label="Responsive mobile layout"><Toggle on={f.appearance.responsiveMobile} onChange={v => setAppr({ responsiveMobile: v })} /></Row>
                <Row label="Show “Save $X vs à la carte” callout" hint="Highlights package savings on package cards"><Toggle on={f.appearance.showSavings} onChange={v => setAppr({ showSavings: v })} /></Row>
                <Row label="Show photos on product cards"><Toggle on={f.appearance.showPackageImages} onChange={v => setAppr({ showPackageImages: v })} /></Row>
                <Row label="Expand services by default" hint="Off = services start collapsed under their categories"><Toggle on={f.appearance.servicesExpanded} onChange={v => setAppr({ servicesExpanded: v })} /></Row>
              </>
            )}

            {/* Package benefits — complimentary merchandising strip (per form) */}
            <div style={{ marginTop: 20, paddingTop: 18, borderTop: "1px solid #EEF1F4" }}>
              <Row label="Show a “complimentary with every package” strip" hint="Shown below the package grid, above recommended services. Only list perks that genuinely apply to every package. Informational only — it never adds charges, cart items or scheduling.">
                <Toggle on={f.packageBenefits.enabled} onChange={v => setBenefits({ enabled: v })} />
              </Row>
              {f.packageBenefits.enabled && (
                <div style={{ marginTop: 12 }}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label style={labelStyle}>Section heading</label>
                <input type="text" value={f.packageBenefits.heading} onChange={e => setBenefits({ heading: e.target.value })} placeholder="Complimentary with every package" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
              </div>
              <div>
                <label style={labelStyle}>Subtitle <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(optional)</span></label>
                <input type="text" value={f.packageBenefits.subtitle} onChange={e => setBenefits({ subtitle: e.target.value })} placeholder="More value. Every listing. At no additional cost." style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "16px 0 10px", gap: 10 }}>
              <span style={{ fontSize: 12.5, color: "#6B7280" }}>{f.packageBenefits.items.length === 0 ? "No benefits yet." : `${f.packageBenefits.items.length} benefit${f.packageBenefits.items.length === 1 ? "" : "s"}`}</span>
              <button type="button" onClick={addBenefit} disabled={f.packageBenefits.items.length >= 12}
                style={{ minHeight: 40, padding: "0 12px", fontSize: 13, fontWeight: 600, color: ACCENT, background: ACCENT_SOFT, border: "none", borderRadius: 9, cursor: f.packageBenefits.items.length >= 12 ? "not-allowed" : "pointer", opacity: f.packageBenefits.items.length >= 12 ? 0.5 : 1 }}>+ Add benefit</button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {f.packageBenefits.items.map((b, i) => (
                <div key={b.id}
                  draggable
                  onDragStart={() => setDragBenefit(i)}
                  onDragOver={e => e.preventDefault()}
                  onDrop={() => { if (dragBenefit !== null) moveBenefit(dragBenefit, i); setDragBenefit(null); }}
                  onDragEnd={() => setDragBenefit(null)}
                  style={{ border: "1px solid #E9ECF0", borderRadius: 11, padding: 12, background: dragBenefit === i ? "#F1F5F9" : "#FAFBFC" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
                    <span title="Drag to reorder" style={{ cursor: "grab", color: "#9CA3AF", fontSize: 18, lineHeight: "44px", userSelect: "none", padding: "0 2px" }}>⋮⋮</span>
                    <IconPicker value={b.icon} onChange={v => updateBenefit(b.id, { icon: v })} />
                    <input type="text" value={b.title} onChange={e => updateBenefit(b.id, { title: e.target.value })} placeholder="Benefit title" style={{ ...inputStyle, flex: "1 1 160px", minWidth: 0 }} onFocus={focusIn} onBlur={focusOut} />
                    <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                      <button type="button" onClick={() => moveBenefit(i, i - 1)} disabled={i === 0} aria-label="Move up" style={{ width: 36, height: 44, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: i === 0 ? "not-allowed" : "pointer", color: "#64748B", opacity: i === 0 ? 0.4 : 1 }}>↑</button>
                      <button type="button" onClick={() => moveBenefit(i, i + 1)} disabled={i === f.packageBenefits.items.length - 1} aria-label="Move down" style={{ width: 36, height: 44, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: i === f.packageBenefits.items.length - 1 ? "not-allowed" : "pointer", color: "#64748B", opacity: i === f.packageBenefits.items.length - 1 ? 0.4 : 1 }}>↓</button>
                      <button type="button" onClick={() => removeBenefit(b.id)} aria-label="Remove benefit" style={{ width: 44, height: 44, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: "pointer", color: "#DC2626", fontSize: 18 }}>×</button>
                    </div>
                  </div>
                  <input type="text" value={b.description} onChange={e => updateBenefit(b.id, { description: e.target.value })} placeholder="Short description (optional)" style={{ ...inputStyle, marginTop: 8 }} onFocus={focusIn} onBlur={focusOut} />
                </div>
              ))}
            </div>

            {/* Live preview — desktop + mobile */}
            {f.packageBenefits.items.some(b => b.title || b.description) && (
              <div style={{ marginTop: 16 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
                  <label style={{ ...labelStyle, margin: 0 }}>Live preview</label>
                  <div style={{ display: "inline-flex", background: "#F1F5F9", borderRadius: 8, padding: 3, gap: 3 }}>
                    {["desktop", "mobile"].map(m => (
                      <button key={m} type="button" onClick={() => setBenefitPreview(m)}
                        style={{ border: "none", background: benefitPreview === m ? "#fff" : "transparent", color: benefitPreview === m ? "#0F172A" : "#64748B", fontSize: 12, fontWeight: 600, padding: "5px 12px", borderRadius: 6, cursor: "pointer", textTransform: "capitalize", boxShadow: benefitPreview === m ? "0 1px 2px rgba(0,0,0,0.08)" : "none" }}>{m}</button>
                    ))}
                  </div>
                </div>
                <div style={{ background: "#F8F9FA", borderRadius: 12, padding: 14, display: "flex", justifyContent: "center" }}>
                  <div style={{ width: benefitPreview === "mobile" ? 340 : "100%", maxWidth: "100%", background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12, padding: benefitPreview === "mobile" ? 18 : 24 }}>
                    {f.packageBenefits.heading && <div style={{ fontSize: 16, fontWeight: 600, color: "#111827", textAlign: "center" }}>{f.packageBenefits.heading}</div>}
                    {f.packageBenefits.subtitle && <div style={{ fontSize: 12.5, color: "#6B7280", textAlign: "center", marginTop: 4 }}>{f.packageBenefits.subtitle}</div>}
                    <div style={{ display: "grid", gridTemplateColumns: benefitPreview === "mobile" ? "repeat(2,1fr)" : "repeat(3,1fr)", gap: 16, marginTop: 16 }}>
                      {f.packageBenefits.items.filter(b => b.title || b.description).map(b => (
                        <div key={b.id} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                          <span style={{ color: ACCENT, flexShrink: 0, display: "inline-flex", marginTop: 1 }}><BenefitIcon icon={b.icon} size={24} /></span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13.5, fontWeight: 600, color: "#111827", lineHeight: 1.3 }}>{b.title}</div>
                            {b.description && <div style={{ fontSize: 11.5, color: "#6B7280", marginTop: 2, lineHeight: 1.4 }}>{b.description}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
                </div>
              )}
            </div>
          </Stage>

          {/* 3 — Property */}
          <Stage n={3} optional enabled={f.steps.property} onToggle={v => setStep("property", v)}
            title="Property details" badge="Step"
            desc="Collect the shoot address and property size before showing services.">
            <Row label="Require property address" hint="Make the address mandatory to continue">
              <Toggle on={f.propertyRequired} onChange={v => set({ propertyRequired: v })} />
            </Row>
            <Row label="Ask for square footage first" hint="Off = clients see packages right away (as “From $…”); size is still collected on this step">
              <Toggle on={f.requireSqft} onChange={v => set({ requireSqft: v })} />
            </Row>
            <div style={{ marginTop: 14, paddingTop: 6, borderTop: "1px solid #F3F4F6" }}>
              <InheritField label="Ask for APN / Land Parcel number" hint="Adds an Assessor’s Parcel Number field to the property step" value={f.enableApn} onChange={v => set({ enableApn: v })} globalVal={gEnableApn} />
              <InheritField label="Require address in a service zone" hint="Blocks booking when the address falls outside your Service Areas" value={f.requireServiceArea} onChange={v => set({ requireServiceArea: v })} globalVal={gRequireZone} />
            </div>
          </Stage>

          {/* 4 — Services */}
          <Stage n={4} title="Services" badge="Always on"
            desc="What this form sells. Choose the product types to show and, optionally, limit to specific categories.">
            <label style={labelStyle}>Product types</label>
            <Row label="Packages"><Toggle on={f.show.packages} onChange={v => setShow("packages", v)} /></Row>
            <Row label="Services"><Toggle on={f.show.services} onChange={v => setShow("services", v)} /></Row>
            <Row label="Add-ons"><Toggle on={f.show.addons} onChange={v => setShow("addons", v)} /></Row>
            <Row label="Retainers"><Toggle on={f.show.retainers} onChange={v => setShow("retainers", v)} /></Row>

            <label style={{ ...labelStyle, marginTop: 16 }}>Category filtering</label>
            <p style={{ fontSize: 12, color: "#9CA3AF", margin: "0 0 10px" }}>Leave all off to show the whole catalog. Pick one or more and only products tagged with those categories appear (untagged products are hidden).</p>
            {categories.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "#9CA3AF", fontStyle: "italic" }}>No categories yet — add them with “Manage categories”, then tag products in the Product Catalog.</p>
            ) : (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {categories.map(c => {
                  const on = f.categoryKeys.includes(c.key);
                  return (
                    <button key={c.key} type="button" onClick={() => toggleCategory(c.key)}
                      style={{ minHeight: 38, padding: "0 14px", borderRadius: 99, border: "1px solid", borderColor: on ? ACCENT : "#E9ECF0", background: on ? ACCENT : "#fff", color: on ? "#fff" : "#4B5261", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                      {c.label}
                    </button>
                  );
                })}
              </div>
            )}
          </Stage>

          {/* 5 — Questions */}
          <Stage n={5} title="Questions" badge="Optional"
            desc="Extra intake questions clients answer during booking.">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 10 }}>
              <span style={{ fontSize: 12.5, color: "#6B7280" }}>{f.customFields.length === 0 ? "No custom questions yet." : `${f.customFields.length} question${f.customFields.length === 1 ? "" : "s"}`}</span>
              <button type="button" onClick={addField} style={{ minHeight: 40, padding: "0 12px", fontSize: 13, fontWeight: 600, color: ACCENT, background: ACCENT_SOFT, border: "none", borderRadius: 9, cursor: "pointer" }}>+ Add question</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {f.customFields.map(field => (
                <div key={field.id} style={{ border: "1px solid #E9ECF0", borderRadius: 11, padding: 12, background: "#FAFBFC" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
                    <input type="text" value={field.label} onChange={e => updateField(field.id, { label: e.target.value })} placeholder="Question label" style={{ ...inputStyle, flex: "1 1 160px", minWidth: 0 }} onFocus={focusIn} onBlur={focusOut} />
                    <div style={{ display: "flex", gap: 8, flex: "1 1 160px", minWidth: 0 }}>
                      <select value={field.type} onChange={e => updateField(field.id, { type: e.target.value })} style={{ ...inputStyle, flex: 1, minWidth: 0 }} onFocus={focusIn} onBlur={focusOut}>
                        {FIELD_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                      <button type="button" onClick={() => removeField(field.id)} aria-label="Remove question" style={{ width: 44, height: 44, flexShrink: 0, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: "pointer", color: "#DC2626", fontSize: 18 }}>×</button>
                    </div>
                  </div>
                  {field.type === "select" && (
                    <input type="text" value={(field.options || []).join(", ")} onChange={e => updateField(field.id, { options: e.target.value.split(",").map(s => s.trim()) })} placeholder="Options, comma-separated" style={{ ...inputStyle, marginTop: 8 }} onFocus={focusIn} onBlur={focusOut} />
                  )}
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 7, marginTop: 10, fontSize: 13, color: "#4B5261", cursor: "pointer" }}>
                    <input type="checkbox" checked={!!field.required} onChange={e => updateField(field.id, { required: e.target.checked })} style={{ width: 17, height: 17 }} />
                    Required
                  </label>
                </div>
              ))}
            </div>
          </Stage>

          {/* 6 — Schedule */}
          <Stage n={6} optional enabled={f.steps.schedule} onToggle={v => setStep("schedule", v)}
            title="Schedule" badge="Step"
            desc="Let clients pick a date & time. Off = you arrange timing after the request comes in.">
            <p style={{ margin: "0 0 4px", fontSize: 12.5, color: "#9CA3AF" }}>Availability, lead time and working days follow your account scheduling rules in Settings → Scheduling &amp; policies.</p>
            <InheritField label="Require approval for the chosen time" hint="On = the slot is a request you confirm. Off = instant booking at the selected time." value={f.requireScheduleApproval} onChange={v => set({ requireScheduleApproval: v })} globalVal={gSchedApproval} />
          </Stage>

          {/* 7 — Checkout */}
          <Stage n={7} title="Checkout" badge="Always on"
            desc="How this form takes payment and which agreement clients accept.">
            <label style={labelStyle}>Payment requirement</label>
            <ChoiceGroup
              value={f.payment.mode}
              onChange={v => set({ payment: { ...f.payment, mode: v } })}
              options={[
                { value: "default", label: "Account default", desc: "Settings → Booking" },
                { value: "deposit", label: "Deposit", desc: "Pay a % upfront" },
                { value: "full", label: "Pay in full", desc: "Full amount now" },
                { value: "none", label: "No payment", desc: "Request only" },
              ]}
            />
            {f.payment.mode === "default" && (
              <p style={{ margin: "10px 0 0", fontSize: 12, color: "#9CA3AF" }}>
                Inherits the deposit &amp; payment rules from Settings → Booking &amp; deposit. Change them once and every form on the default follows.
              </p>
            )}
            {f.payment.mode === "deposit" && (
              <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}>
                <input type="number" min={1} max={100} value={f.payment.depositPercent} onChange={e => set({ payment: { ...f.payment, depositPercent: e.target.value } })} style={{ ...inputStyle, width: 110 }} onFocus={focusIn} onBlur={focusOut} />
                <span style={{ fontSize: 13, color: "#6B7280" }}>% deposit collected at booking</span>
              </div>
            )}

            <label style={{ ...labelStyle, marginTop: 18 }}>Service agreement</label>
            <ChoiceGroup
              cols={3}
              value={f.agreement.mode}
              onChange={v => set({ agreement: { ...f.agreement, mode: v } })}
              options={[
                { value: "tenant", label: "Use default", desc: "Account agreement" },
                { value: "custom", label: "Custom", desc: "This form’s text" },
                { value: "none", label: "None", desc: "No agreement" },
              ]}
            />
            {f.agreement.mode === "custom" && (
              <textarea value={f.agreement.text} onChange={e => set({ agreement: { ...f.agreement, text: e.target.value } })} rows={4} placeholder="Agreement text clients must accept" style={{ ...inputStyle, minHeight: 96, marginTop: 10, resize: "vertical" }} onFocus={focusIn} onBlur={focusOut} />
            )}

            <label style={{ ...labelStyle, marginTop: 18 }}>Reassurance lines</label>
            <p style={{ fontSize: 12, color: "#9CA3AF", margin: "0 0 10px" }}>Short trust statements shown near the payment button (e.g. “Secure checkout”, “Licensed &amp; insured”). Empty lines are hidden automatically.</p>
            <Seg value={f.reassurance.mode}
              onChange={m => setReassurance({ mode: m })}
              options={[{ value: "inherit", label: "Account default" }, { value: "custom", label: "Customize for this form" }]} />
            {f.reassurance.mode === "inherit" ? (
              gTrustBadges.length ? (
                <ul style={{ margin: "10px 0 0", paddingLeft: 18, color: "#6B7280", fontSize: 12.5 }}>
                  {gTrustBadges.map((t, i) => <li key={i}>{t}</li>)}
                </ul>
              ) : (
                <p style={{ margin: "10px 0 0", fontSize: 12, color: "#9CA3AF" }}>No account reassurance lines set — nothing is shown.</p>
              )
            ) : (
              <div style={{ marginTop: 10 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {f.reassurance.lines.map((line, i) => (
                    <div key={i} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <input type="text" value={line} onChange={e => updateReassurance(i, e.target.value)} placeholder="e.g. Secure checkout — cancel anytime" style={{ ...inputStyle, flex: 1, minWidth: 0 }} onFocus={focusIn} onBlur={focusOut} />
                      <button type="button" onClick={() => removeReassurance(i)} aria-label="Remove line" style={{ width: 44, height: 44, flexShrink: 0, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: "pointer", color: "#DC2626", fontSize: 18 }}>×</button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addReassurance} style={{ marginTop: 10, minHeight: 40, padding: "0 12px", fontSize: 13, fontWeight: 600, color: ACCENT, background: ACCENT_SOFT, border: "none", borderRadius: 9, cursor: "pointer" }}>+ Add line</button>
              </div>
            )}

            <label style={{ ...labelStyle, marginTop: 18 }}>Tipping</label>
            <InheritField label="Offer an optional tip at checkout" hint="Shows a tip selector before payment. Available only when the form collects payment." value={f.tipsEnabled} onChange={v => set({ tipsEnabled: v })} globalVal={gTips} />
          </Stage>

          {/* 8 — After booking */}
          <Stage n={8} title="After booking" badge="Advanced"
            desc="What happens automatically once a booking comes in through this form.">
            <InheritField label="Create a listing workspace automatically" hint="On = each new booking opens its own listing workspace right away. Off = promote bookings to listings manually. (Existing manual promotion always stays available.)" value={f.autoConvertToListing} onChange={v => set({ autoConvertToListing: v })} globalVal={gAutoConvert} />
          </Stage>

          {/* 9 — Share & embed */}
          <Stage n={9} last title="Share &amp; embed" badge="Publish"
            desc="Where this form lives and how to put it on your site.">
            {savedSlug ? (
              <>
                <label style={labelStyle}>Shareable link</label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <code style={{ flex: "1 1 220px", minWidth: 0, fontSize: 12.5, color: "#475569", background: "#F7F9FB", border: "1px solid #E9ECF0", borderRadius: 8, padding: "9px 11px", overflowX: "auto", whiteSpace: "nowrap" }}>{shareUrl}</code>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={copyShare} style={{ ...shareBtn, color: copied ? "#047857" : "#475569" }}>{copied ? "Copied!" : "Copy link"}</button>
                    <a href={shareUrl} target="_blank" rel="noreferrer" style={shareBtn}>Open ↗</a>
                  </div>
                </div>

                <label style={{ ...labelStyle, marginTop: 16 }}>Embed on your website</label>
                <p style={{ fontSize: 12, color: "#9CA3AF", margin: "0 0 8px" }}>Paste this snippet anywhere. The header and navigation are hidden inside the iframe.</p>
                <pre style={{ fontSize: 11.5, background: "#F8FAFC", border: "1px solid #E9ECF0", borderRadius: 9, padding: 12, color: "#475569", lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0 }}>{embedSnippet}</pre>
                <button type="button" onClick={copyEmbed} style={{ marginTop: 10, minHeight: 40, padding: "0 14px", border: "none", background: ACCENT, color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>{copiedEmbed ? "Embed code copied!" : "Copy embed code"}</button>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: "#6B7280" }}>Save this form to get its shareable link and embed code.</p>
            )}
          </Stage>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 sm:gap-3 px-4 sm:px-5 py-3 border-t border-gray-100 sticky bottom-0 bg-white sm:rounded-b-[18px]"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button onClick={onClose} style={{ minHeight: 44, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 10, fontSize: 14, fontWeight: 500, cursor: "pointer" }}>Cancel</button>
          <button onClick={handleSave} disabled={saving || !f.name.trim()} style={{ minHeight: 44, padding: "0 20px", border: "none", background: ACCENT, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: saving || !f.name.trim() ? "not-allowed" : "pointer", opacity: saving || !f.name.trim() ? 0.6 : 1 }}>{saving ? "Saving…" : "Save form"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Manage categories modal ─────────────────────────────────────────────────
function CategoriesModal({ categories, onSave, onClose }) {
  const [list, setList] = useState(() => categories.map(c => ({ ...c })));
  const [saving, setSaving] = useState(false);
  const [newLabel, setNewLabel] = useState("");

  function add() {
    const label = newLabel.trim();
    if (!label) return;
    const key = label.toLowerCase().replace(/[^a-z0-9\s-]/g, "").replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 40);
    if (!key || list.some(c => c.key === key)) { setNewLabel(""); return; }
    setList(l => [...l, { key, label }]);
    setNewLabel("");
  }
  function remove(key) { setList(l => l.filter(c => c.key !== key)); }

  async function handleSave() {
    setSaving(true);
    await onSave(list);
    setSaving(false);
  }

  return (
    <div className="fixed inset-0 z-[2100] flex items-end sm:items-center justify-center sm:p-4"
      style={{ background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)" }}>
      <div className="fixed inset-0" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-[440px] rounded-t-[18px] sm:rounded-[18px] flex flex-col max-h-[90dvh]"
        style={{ boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)" }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0F172A" }}>Product categories</h2>
          <button onClick={onClose} aria-label="Close" className="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl text-gray-400">×</button>
        </div>
        <div className="px-5 py-4 overflow-y-auto">
          <p style={{ fontSize: 12.5, color: "#6B7280", margin: "0 0 12px" }}>Categories group products so a form can show just the relevant ones. Tag products in the <strong>Product Catalog</strong>.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
            {list.length === 0 && <p style={{ fontSize: 13, color: "#9CA3AF", fontStyle: "italic", margin: 0 }}>No categories yet.</p>}
            {list.map(c => (
              <div key={c.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 12px", border: "1px solid #E9ECF0", borderRadius: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 500, color: "#0F172A" }}>{c.label}</span>
                  <span style={{ fontSize: 11, color: "#9CA3AF", marginLeft: 8 }}>{c.key}</span>
                </div>
                <button onClick={() => remove(c.key)} aria-label="Remove" className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-gray-50" style={{ border: "none", background: "transparent", cursor: "pointer", color: "#DC2626", fontSize: 18 }}>×</button>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input type="text" value={newLabel} onChange={e => setNewLabel(e.target.value)} onKeyDown={e => { if (e.key === "Enter") add(); }} placeholder="New category name" style={{ ...inputStyle, flex: 1 }} onFocus={focusIn} onBlur={focusOut} />
            <button onClick={add} style={{ minHeight: 44, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>Add</button>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-100"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button onClick={onClose} style={{ minHeight: 44, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 10, fontSize: 14, fontWeight: 500, cursor: "pointer" }}>Cancel</button>
          <button onClick={handleSave} disabled={saving} style={{ minHeight: 44, padding: "0 18px", border: "none", background: ACCENT, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.6 : 1 }}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

// A compact segmented selector for a single appearance choice.
function Seg({ value, onChange, options }) {
  return (
    <div style={{ display: "inline-flex", background: "#F1EFEA", borderRadius: 10, padding: 3, gap: 3, flexWrap: "wrap" }}>
      {options.map((o) => {
        const on = String(value) === String(o.value);
        return (
          <button key={String(o.value)} type="button" onClick={() => onChange(o.value)}
            style={{
              border: "none", cursor: "pointer", borderRadius: 8, padding: "7px 13px",
              fontSize: 12.5, fontWeight: 700, transition: "all .14s",
              background: on ? ACCENT : "transparent", color: on ? "#fff" : "#6B7280",
              boxShadow: on ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
            }}>{o.label}</button>
        );
      })}
    </div>
  );
}

// Storefront appearance editor — writes tenant.bookingConfig.storefront. Every
// control maps 1:1 to a CSS variable / root class the Services step reads. The
// defaults shown here ARE the premium rendering defaults, so a tenant that never
// opens this panel keeps the standard look (nothing is forced on other tenants).
function AppearanceModal({ storefront, onSave, onClose }) {
  const sf = storefront || {};
  const [cfg, setCfg] = useState({
    contentWidth:     sf.contentWidth     ?? 1200,
    packageColumns:   sf.packageColumns   ?? 2,
    serviceColumns:   sf.serviceColumns   ?? 3,
    imageRatio:       sf.imageRatio        || "16/9",
    imagePlacement:   sf.imagePlacement    || "edge",
    grouping:         sf.grouping          !== false,
    showDescriptions: sf.showDescriptions  !== false,
    featuredBadges:   sf.featuredBadges     !== false,
    stickySummary:    sf.stickySummary      !== false,
    responsiveMobile: sf.responsiveMobile   !== false,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setCfg((c) => ({ ...c, [k]: v }));

  async function handleSave() {
    setSaving(true);
    await onSave(cfg);
    setSaving(false);
  }

  const choiceRow = (label, hint, node) => (
    <div style={{ padding: "12px 0", borderBottom: "1px solid #F3F4F6" }}>
      <div style={{ marginBottom: 8 }}>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "#0F172A" }}>{label}</p>
        {hint && <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9CA3AF" }}>{hint}</p>}
      </div>
      {node}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[2100] flex items-end sm:items-center justify-center sm:p-4"
      style={{ background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)" }}>
      <div className="fixed inset-0" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-[520px] rounded-t-[18px] sm:rounded-[18px] flex flex-col max-h-[90dvh]"
        style={{ boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)" }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0F172A" }}>Storefront appearance</h2>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9CA3AF" }}>Applies to every booking flow for this account.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl text-gray-400">×</button>
        </div>

        <div className="px-5 py-3 overflow-y-auto">
          {choiceRow("Content width", "Maximum width of the booking content area.",
            <Seg value={cfg.contentWidth} onChange={set("contentWidth")}
              options={[{ value: 900, label: "900px" }, { value: 1200, label: "1200px" }, { value: 1440, label: "1440px" }, { value: "full", label: "Full width" }]} />)}

          {choiceRow("Package columns", "How many package cards sit side by side on desktop.",
            <Seg value={cfg.packageColumns} onChange={set("packageColumns")}
              options={[{ value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" }]} />)}

          {choiceRow("Individual service columns", "Grid width for the Individual Services tab.",
            <Seg value={cfg.serviceColumns} onChange={set("serviceColumns")}
              options={[{ value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" }]} />)}

          {choiceRow("Image aspect ratio", "Shape of package & service cover images.",
            <Seg value={cfg.imageRatio} onChange={set("imageRatio")}
              options={[{ value: "16/9", label: "16:9" }, { value: "4/3", label: "4:3" }, { value: "1/1", label: "1:1" }, { value: "21/9", label: "Cinematic" }]} />)}

          {choiceRow("Image placement", "Edge-to-edge covers, or inset with a framed border.",
            <Seg value={cfg.imagePlacement} onChange={set("imagePlacement")}
              options={[{ value: "edge", label: "Edge-to-edge" }, { value: "inset", label: "Inset" }]} />)}

          <Row label="Package grouping" hint="Merge packages that share a group key into one card with a variant selector.">
            <Toggle on={cfg.grouping} onChange={set("grouping")} />
          </Row>
          <Row label="Product descriptions" hint="Show the short summary line on each card.">
            <Toggle on={cfg.showDescriptions} onChange={set("showDescriptions")} />
          </Row>
          <Row label="Featured badges" hint="Show the “Recommended” / “Popular” badge on featured items.">
            <Toggle on={cfg.featuredBadges} onChange={set("featuredBadges")} />
          </Row>
          <Row label="Sticky booking summary" hint="Keep the running total & continue bar pinned to the bottom.">
            <Toggle on={cfg.stickySummary} onChange={set("stickySummary")} />
          </Row>
          <Row label="Responsive mobile layouts" hint="Collapse to fewer columns on small screens.">
            <Toggle on={cfg.responsiveMobile} onChange={set("responsiveMobile")} />
          </Row>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-100"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button onClick={onClose} style={{ minHeight: 44, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 10, fontSize: 14, fontWeight: 500, cursor: "pointer" }}>Cancel</button>
          <button onClick={handleSave} disabled={saving} style={{ minHeight: 44, padding: "0 18px", border: "none", background: ACCENT, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.6 : 1 }}>{saving ? "Saving…" : "Save appearance"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────
export default function BookingForms() {
  const [forms, setForms] = useState([]);
  const [tenant, setTenant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(undefined); // undefined=closed, null=new, obj=edit
  const [catsOpen, setCatsOpen] = useState(false);
  const [msg, setMsg] = useState({ text: "", type: "success" });
  const [copiedId, setCopiedId] = useState(null);
  const msgTimer = useRef(null);

  const { userRole } = useDashboardPermissions();
  const isOwnerOrAdmin = userRole === "owner" || userRole === "admin" || userRole === null;

  const categories = Array.isArray(tenant?.productCategories) ? tenant.productCategories : [];
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  function flash(text, type = "success") {
    setMsg({ text, type });
    clearTimeout(msgTimer.current);
    msgTimer.current = setTimeout(() => setMsg({ text: "", type: "success" }), 3200);
  }

  async function loadAll() {
    const token = await auth.currentUser?.getIdToken();
    if (!token) { setLoading(false); return; }
    const h = { Authorization: `Bearer ${token}` };
    const [formsRes, tenantRes] = await Promise.all([
      fetch("/api/dashboard/forms", { headers: h }),
      fetch("/api/dashboard/tenant", { headers: h }),
    ]);
    if (formsRes.ok) { const d = await formsRes.json(); setForms(d.forms || []); }
    if (tenantRes.ok) { const d = await tenantRes.json(); setTenant(d.tenant || null); }
    setLoading(false);
  }

  useEffect(() => { loadAll(); }, []);

  async function saveForm(payload) {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/dashboard/forms", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      await loadAll();
      setEditing(undefined);
      flash(payload.id ? "Form updated" : "Form created");
    } else {
      const d = await res.json().catch(() => ({}));
      flash(d.error || "Could not save form", "error");
    }
  }

  async function toggleActive(form) {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/dashboard/forms", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, active: !form.active }),
    });
    if (res.ok) { await loadAll(); } else { flash("Could not update form", "error"); }
  }

  async function deleteForm(form) {
    if (!confirm(`Delete the "${form.name}" form? Its shareable link will stop working.`)) return;
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/dashboard/forms/${form.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) { await loadAll(); flash("Form deleted"); } else { flash("Could not delete form", "error"); }
  }

  async function saveCategories(list) {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/dashboard/tenant", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ productCategories: list }),
    });
    if (res.ok) { await loadAll(); setCatsOpen(false); flash("Categories saved"); } else { flash("Could not save categories", "error"); }
  }

  function formUrl(form) { return `${origin}/${tenant?.slug || ""}/book/f/${form.slug}`; }
  function copyLink(form) {
    const url = formUrl(form);
    navigator.clipboard?.writeText(url).then(() => { setCopiedId(form.id); setTimeout(() => setCopiedId(null), 1600); }).catch(() => {});
  }

  function paymentLabel(form) {
    const m = form.payment?.mode;
    if (m === "none") return "No payment";
    if (m === "full") return "Pay in full";
    if (m === "deposit") return `${form.payment?.depositPercent ?? 50}% deposit`;
    return "Account default";
  }

  // Compact chips describing the journey a form runs, mirroring the editor stages.
  function journeyChips(form) {
    const chips = [];
    if (form.steps?.property !== false) chips.push("Property");
    chips.push("Services");
    if (form.steps?.schedule !== false) chips.push("Schedule");
    chips.push("Checkout");
    return chips;
  }

  if (loading) {
    return <div><p style={{ fontSize: 13, color: "#9CA3AF" }}>Loading…</p></div>;
  }

  const outlineBtn = "inline-flex items-center justify-center min-h-[40px] px-3 rounded-lg border border-gray-200 bg-white text-[#475569] text-[13px] font-semibold hover:border-gray-300 transition-colors";

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-5">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>Booking Forms</h2>
          <p style={{ fontSize: 13.5, color: "#6B7280", marginTop: 4, maxWidth: 560 }}>Separate booking flows — each with its own link, products, questions, and payment rules. The editor walks the real customer journey step by step.</p>
        </div>
        {isOwnerOrAdmin && (
          <div className="flex items-center gap-2 flex-shrink-0">
            <button onClick={() => setCatsOpen(true)} className={outlineBtn}>Manage categories</button>
            <button onClick={() => setEditing(null)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-lg text-white text-[13px] font-semibold"
              style={{ background: ACCENT }}>
              <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
              New form
            </button>
          </div>
        )}
      </div>

      {/* Toast */}
      {msg.text && (
        <div style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 10, fontSize: 13, fontWeight: 500, background: msg.type === "error" ? "#FEE2E2" : "#ECFDF5", color: msg.type === "error" ? "#B91C1C" : "#047857", border: `1px solid ${msg.type === "error" ? "#FCA5A5" : "#A7F3D0"}` }}>{msg.text}</div>
      )}

      {/* Default form card */}
      <div style={{ border: `1px dashed ${ACCENT}55`, borderRadius: 14, padding: 16, marginBottom: 14, background: ACCENT_SOFT }}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0F172A" }}>Default booking form <span style={{ fontSize: 11, fontWeight: 600, color: ACCENT }}>· always on</span></p>
          <p style={{ margin: "3px 0 0", fontSize: 12.5, color: "#6B7280" }}>Shows your full catalog. This is your main booking link.</p>
        </div>
        <code style={{ fontSize: 12.5, color: "#475569", background: "#fff", border: "1px solid #E9ECF0", borderRadius: 8, padding: "7px 10px", alignSelf: "flex-start" }}>/{tenant?.slug || "…"}/book</code>
      </div>

      {/* Forms list */}
      {forms.length === 0 ? (
        <div style={{ border: "1px solid #E9ECF0", borderRadius: 14, padding: "40px 20px", textAlign: "center" }}>
          <p style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "#0F172A" }}>No custom forms yet</p>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "#6B7280" }}>Create a form to offer a tailored booking flow — e.g. a real-estate form or a retainer form.</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {forms.map(form => (
            <div key={form.id} style={{ border: "1px solid #E9ECF0", borderRadius: 14, padding: 16, background: "#fff", opacity: form.active ? 1 : 0.68 }}>
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: "#0F172A" }}>{form.name}</h3>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", padding: "2px 8px", borderRadius: 99, background: form.active ? "#ECFDF5" : "#F3F4F6", color: form.active ? "#047857" : "#9CA3AF" }}>{form.active ? "Active" : "Inactive"}</span>
                  </div>

                  {/* Journey chips — the stages this form runs */}
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
                    {journeyChips(form).map((c, i, arr) => (
                      <span key={c} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600, color: ACCENT, background: ACCENT_SOFT, borderRadius: 99, padding: "3px 9px" }}>{c}</span>
                        {i < arr.length - 1 && <span style={{ color: "#CBD5E1", fontSize: 11 }}>→</span>}
                      </span>
                    ))}
                  </div>

                  <div style={{ display: "flex", gap: 10, marginTop: 10, flexWrap: "wrap", fontSize: 12, color: "#6B7280" }}>
                    <span>{form.categoryKeys?.length ? `${form.categoryKeys.length} categor${form.categoryKeys.length === 1 ? "y" : "ies"}` : "Full catalog"}</span>
                    <span>·</span>
                    <span>{form.customFields?.length || 0} question{(form.customFields?.length || 0) === 1 ? "" : "s"}</span>
                    <span>·</span>
                    <span>{paymentLabel(form)}</span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                    <code style={{ fontSize: 12, color: "#475569", background: "#F7F9FB", border: "1px solid #E9ECF0", borderRadius: 8, padding: "6px 10px", maxWidth: "100%", overflowX: "auto", whiteSpace: "nowrap" }}>/{tenant?.slug || "…"}/book/f/{form.slug}</code>
                    <button onClick={() => copyLink(form)} className={outlineBtn} style={{ color: copiedId === form.id ? "#047857" : undefined }}>{copiedId === form.id ? "Copied!" : "Copy link"}</button>
                    <a href={formUrl(form)} target="_blank" rel="noreferrer" className={outlineBtn} style={{ textDecoration: "none" }}>Open ↗</a>
                  </div>
                </div>

                {isOwnerOrAdmin && (
                  <div className="flex items-center gap-2 flex-shrink-0 self-start">
                    <Toggle on={form.active} onChange={() => toggleActive(form)} />
                    <button onClick={() => setEditing(form)} className={outlineBtn}>Edit</button>
                    <button onClick={() => deleteForm(form)} className={outlineBtn} style={{ color: "#DC2626" }}>Delete</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <p style={{ fontSize: 12, color: "#9CA3AF", marginTop: 16 }}>
        The client-portal “Book New Shoot” form is chosen in <strong>Settings → Client Portal &amp; Delivery</strong>.
      </p>

      {editing !== undefined && (
        <FormModal form={editing} categories={categories} tenantSlug={tenant?.slug} origin={origin} tenantConfig={tenant?.bookingConfig} onSave={saveForm} onClose={() => setEditing(undefined)} />
      )}
      {catsOpen && (
        <CategoriesModal categories={categories} onSave={saveCategories} onClose={() => setCatsOpen(false)} />
      )}
    </div>
  );
}
