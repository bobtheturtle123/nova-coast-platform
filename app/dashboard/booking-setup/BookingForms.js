"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import { auth } from "@/lib/firebase";
import { useDashboardPermissions } from "@/lib/dashboardPermissions";
import BenefitIcon, { BENEFIT_ICONS } from "@/components/booking/BenefitIcon";

/**
 * Booking Forms — tailored public booking flows.
 *
 * The form editor is a full-page, two-panel workspace: a scrollable settings
 * rail on the left (organized into five collapsible groups) and a persistent,
 * interactive live preview of the REAL customer-facing booking form on the
 * right. The preview is the genuine booking components rendered in a guarded
 * "preview mode" (no bookings, payment intents, invoices, listings, calendar
 * holds, notifications or CRM writes), fed the server-resolved catalog for the
 * unsaved form config — so what the owner sees is exactly what a customer would,
 * with this account's real products, images, pricing and branding.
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

// A single settings row.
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

// Direct on/off control for a boolean that defaults to the account setting.
// value: null = inherit the account default (the switch reflects it); true/false
// = explicit per-form override. A single click flips it to an explicit value and
// updates the preview. When overridden, a subtle "Reset to account default"
// action clears it back to null. (§4 — no Customize step for simple booleans.)
function BoolField({ label, hint, value, onChange, globalVal }) {
  const custom = value != null;
  const effective = custom ? value === true : !!globalVal;
  return (
    <div style={{ padding: "11px 0", borderBottom: "1px solid #F3F4F6" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
        <div style={{ minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 13.5, fontWeight: 500, color: "#0F172A" }}>{label}</p>
          {hint && <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9CA3AF" }}>{hint}</p>}
        </div>
        <Toggle on={effective} onChange={(v) => onChange(v)} />
      </div>
      {custom && (
        <button type="button" onClick={() => onChange(null)}
          style={{ marginTop: 7, background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 11.5, color: "#9CA3AF", textDecoration: "underline" }}>
          Reset to account default ({globalVal ? "On" : "Off"})
        </button>
      )}
    </div>
  );
}

// ── Collapsible group (top-level nav section in the left rail) ───────────────
function Group({ title, caption, open, onToggle, children }) {
  return (
    <div style={{ border: "1px solid #E9ECF0", borderRadius: 14, background: "#fff", marginBottom: 12, overflow: "hidden" }}>
      <button type="button" onClick={onToggle}
        style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "13px 15px", background: open ? ACCENT_SOFT : "#fff", border: "none", cursor: "pointer", textAlign: "left" }}>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 12, fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: open ? ACCENT : "#0F172A" }}>{title}</span>
          {caption && <span style={{ display: "block", fontSize: 11.5, color: "#9CA3AF", marginTop: 3 }}>{caption}</span>}
        </span>
        <span style={{ color: ACCENT, fontSize: 11, transform: open ? "rotate(90deg)" : "none", transition: "transform .15s", flexShrink: 0 }}>▶</span>
      </button>
      {open && <div style={{ padding: "2px 15px 10px" }}>{children}</div>}
    </div>
  );
}

// ── Collapsible subsection inside a group ────────────────────────────────────
// Expanding a subsection navigates the live preview to its relevant step (§3).
// `optional` subsections (booking steps) carry an on/off toggle in the header.
function Section({ title, badge, open, onToggle, optional, enabled = true, onToggleEnabled, children }) {
  return (
    <div style={{ borderTop: "1px solid #F3F4F6" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "11px 0" }}>
        <button type="button" onClick={onToggle}
          style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", cursor: "pointer", textAlign: "left", padding: 0, minWidth: 0 }}>
          <span style={{ color: "#9CA3AF", fontSize: 10, transform: open ? "rotate(90deg)" : "none", transition: "transform .15s", flexShrink: 0 }}>▶</span>
          <span style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>{title}</span>
          {badge && <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.03em", color: optional && !enabled ? "#9CA3AF" : ACCENT, background: optional && !enabled ? "#F3F4F6" : ACCENT_SOFT, borderRadius: 99, padding: "2px 7px" }}>{optional ? (enabled ? badge : "Off") : badge}</span>}
        </button>
        {optional && <Toggle on={enabled} onChange={onToggleEnabled} />}
      </div>
      {open && (
        <div style={{ padding: "2px 0 14px 18px" }}>
          {optional && !enabled
            ? <p style={{ margin: 0, fontSize: 12.5, color: "#9CA3AF" }}>This step is turned off — customers skip it. Turn it on to configure.</p>
            : children}
        </div>
      )}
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

// ── Visual layout selectors (§7) ─────────────────────────────────────────────
// Package/service columns shown as miniature grid illustrations.
function VisualColumns({ value, onChange, options }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {options.map(n => {
        const on = Number(value) === n;
        return (
          <button key={n} type="button" onClick={() => onChange(n)}
            style={{ padding: 8, border: on ? `1.5px solid ${ACCENT}` : "1.5px solid #E9ECF0", background: on ? ACCENT_SOFT : "#fff", borderRadius: 10, cursor: "pointer", width: 76 }}>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${n},1fr)`, gap: 3 }}>
              {Array.from({ length: n }).map((_, i) => <span key={i} style={{ height: 22, borderRadius: 3, background: on ? ACCENT : "#CBD5E1" }} />)}
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, color: on ? ACCENT : "#6B7280", marginTop: 6, textAlign: "center" }}>{n} cols</div>
          </button>
        );
      })}
    </div>
  );
}

// Image ratio shown as a visual aspect-ratio example.
function VisualRatio({ value, onChange, options }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {options.map(o => {
        const on = value === o.v;
        const [w, h] = o.v.split("/").map(Number);
        return (
          <button key={o.v} type="button" onClick={() => onChange(o.v)}
            style={{ padding: 8, border: on ? `1.5px solid ${ACCENT}` : "1.5px solid #E9ECF0", background: on ? ACCENT_SOFT : "#fff", borderRadius: 10, cursor: "pointer", width: 76, display: "flex", flexDirection: "column", alignItems: "center", gap: 7 }}>
            <span style={{ width: 52, aspectRatio: `${w}/${h}`, background: on ? ACCENT : "#CBD5E1", borderRadius: 3, display: "block" }} />
            <span style={{ fontSize: 11, fontWeight: 700, color: on ? ACCENT : "#6B7280" }}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// Content width shown as a miniature storefront.
function VisualWidth({ value, onChange, options }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {options.map(o => {
        const on = String(value) === String(o.v);
        return (
          <button key={String(o.v)} type="button" onClick={() => onChange(o.v)}
            style={{ padding: 8, border: on ? `1.5px solid ${ACCENT}` : "1.5px solid #E9ECF0", background: on ? ACCENT_SOFT : "#fff", borderRadius: 10, cursor: "pointer", width: 88 }}>
            <div style={{ height: 36, background: "#F1F5F9", borderRadius: 5, display: "flex", justifyContent: "center", alignItems: "stretch", padding: 4 }}>
              <div style={{ width: `${o.frac * 100}%`, background: on ? ACCENT : "#CBD5E1", borderRadius: 3 }} />
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, color: on ? ACCENT : "#6B7280", marginTop: 6, textAlign: "center" }}>{o.label}</div>
          </button>
        );
      })}
    </div>
  );
}

// Icon chooser for a benefit row — a current-icon swatch that opens a grid popover.
function IconPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  // The editor's left rail scrolls (overflow:auto), which would clip an
  // absolutely-positioned popover. Anchor it to the viewport with position:fixed,
  // computed from the trigger's rect, so the icon grid is never hidden.
  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const W = 232, H = 188;
    let left = r.left;
    let top = r.bottom + 4;
    if (left + W > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - W);
    if (top + H > window.innerHeight - 8) top = Math.max(8, r.top - 4 - H); // flip above if no room below
    setPos({ left, top });
  };
  useEffect(() => {
    if (!open) return;
    place();
    function onDoc(e) {
      if (ref.current && ref.current.contains(e.target)) return;
      if (popRef.current && popRef.current.contains(e.target)) return;
      setOpen(false);
    }
    function onScrollResize() { place(); }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("resize", onScrollResize);
    window.addEventListener("scroll", onScrollResize, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("resize", onScrollResize);
      window.removeEventListener("scroll", onScrollResize, true);
    };
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }}>
      <button ref={btnRef} type="button" onClick={() => setOpen(o => !o)} aria-label="Choose icon"
        style={{ width: 44, height: 44, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 10, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", color: ACCENT }}>
        <BenefitIcon icon={value} size={22} />
      </button>
      {open && pos && (
        <div ref={popRef} style={{ position: "fixed", zIndex: 1000, top: pos.top, left: pos.left, width: 232, padding: 8, background: "#fff", border: "1px solid #E9ECF0", borderRadius: 12, boxShadow: "0 12px 32px rgba(15,23,42,0.16)", display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 4 }}>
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

// A compact segmented selector.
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

// Preview step labels.
const STEP_LABELS = {
  property: "Property",
  services: "Packages & services",
  schedule: "Scheduling",
  checkout: "Checkout",
  confirmation: "Confirmation",
};
const DEVICE_WIDTHS = { desktop: null, tablet: 834, mobile: 390 };

// ── Full-page two-panel form editor ─────────────────────────────────────────
function FormEditor({ form, categories, tenantSlug, tenantConfig, origin, hasServiceZones, onSave, onClose }) {
  const initial = useMemo(() => ({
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
        responsiveMobile: true,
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
    // Optional property-preparation guide shown after booking (confirmation page
    // + customer email). Disabled by default; only surfaced when a URL is set.
    prepGuide: {
      enabled:     form?.prepGuide?.enabled === true,
      url:         form?.prepGuide?.url || "",
      label:       form?.prepGuide?.label || "",
      description: form?.prepGuide?.description || "",
    },
  }), [form]);

  const [f, setF] = useState(initial);

  // Account-wide defaults shown as the inherited value for BoolFields.
  const tc = tenantConfig || {};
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

  // ── Navigation / preview state ────────────────────────────────────────────
  const firstStep = f.steps.property !== false ? "property" : "services";
  const availableSteps = ["property", "services", "schedule", "checkout", "confirmation"].filter(s => {
    if (s === "property") return f.steps.property !== false;
    if (s === "schedule") return f.steps.schedule !== false;
    return true;
  });
  const [openGroup, setOpenGroup] = useState("general");
  const [openSection, setOpenSection] = useState("details");
  const [previewStep, setPreviewStep] = useState(firstStep);
  const [device, setDevice] = useState("desktop");
  const [previewFull, setPreviewFull] = useState(false);
  const [mobileTab, setMobileTab] = useState("edit"); // below lg: edit | preview
  const [sample, setSample] = useState({ squareFootage: 2500, propertyType: "residential" });
  const [catalog, setCatalog] = useState(null);
  const [previewReady, setPreviewReady] = useState(false);
  // Track the signed-in user so the preview catalog POST runs once Firebase has
  // restored auth. Without this the debounced POST can fire before auth.currentUser
  // exists, bail with no token, and never retry → the preview spins forever.
  const [authUser, setAuthUser] = useState(() => auth.currentUser);
  const iframeRef = useRef(null);

  useEffect(() => auth.onAuthStateChanged((u) => setAuthUser(u)), []);

  // If a disabled step is selected, fall back to the entry step.
  useEffect(() => {
    if (!availableSteps.includes(previewStep)) setPreviewStep(firstStep);
  }, [availableSteps, previewStep, firstStep]);

  function navPreview(step) {
    const target = availableSteps.includes(step) ? step : firstStep;
    setPreviewStep(target);
  }
  // Open a subsection and point the preview at its relevant step (§3).
  function openSub(id, step) {
    setOpenSection(prev => (prev === id ? null : id));
    if (step && openSection !== id) navPreview(step);
  }
  function openGrp(id, step) {
    const next = openGroup === id ? null : id;
    setOpenGroup(next);
    if (next && step) navPreview(step);
  }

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
    setF(prev => ({ ...prev, customFields: [...prev.customFields, { id: newId(), label: "", type: "text", required: false, options: [], display: "options" }] }));
  }
  function updateField(id, patch) {
    setF(prev => ({ ...prev, customFields: prev.customFields.map(x => x.id === id ? { ...x, ...patch } : x) }));
  }
  function removeField(id) {
    setF(prev => ({ ...prev, customFields: prev.customFields.filter(x => x.id !== id) }));
  }

  // Package-benefits editor helpers.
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

  // Reassurance-line helpers.
  const setReassurance = (patch) => setF(prev => ({ ...prev, reassurance: { ...prev.reassurance, ...patch } }));
  const setPrepGuide = (patch) => setF(prev => ({ ...prev, prepGuide: { ...prev.prepGuide, ...patch } }));
  function addReassurance() { setReassurance({ lines: [...f.reassurance.lines, ""] }); }
  function updateReassurance(i, val) { setReassurance({ lines: f.reassurance.lines.map((x, n) => n === i ? val : x) }); }
  function removeReassurance(i) { setReassurance({ lines: f.reassurance.lines.filter((_, n) => n !== i) }); }

  // ── Unsaved-changes tracking ───────────────────────────────────────────────
  const fJson = JSON.stringify(f);
  const savedJson = useRef(JSON.stringify(initial));
  const dirty = fJson !== savedJson.current;

  // ── Live preview plumbing ──────────────────────────────────────────────────
  // Debounced: POST the UNSAVED form config to the owner-scoped preview catalog
  // endpoint, which runs the exact server resolution (normalizeForm →
  // getTenantCatalog → effectiveBookingConfig). The resolved catalog is then
  // posted into the iframe. No drift from the real storefront; no writes.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      if (!tenantSlug) return;
      // Fallback so the preview can never hang: if the owner-scoped preview POST is
      // unavailable (no token yet, auth hiccup, non-ok), load the public catalog
      // (the saved form, or tenant default) so SOMETHING renders. Live edits still
      // flow through the POST path once it succeeds.
      async function loadFallback() {
        try {
          const fs = f.slug ? `?form=${encodeURIComponent(f.slug)}` : "";
          const r = await fetch(`/api/tenant-public/${tenantSlug}/catalog${fs}`);
          if (!r.ok) return;
          const d = await r.json();
          if (!cancelled) setCatalog((prev) => prev || d);
        } catch { /* best-effort */ }
      }
      try {
        const token = await (authUser || auth.currentUser)?.getIdToken();
        if (!token) { await loadFallback(); return; }
        const res = await fetch(`/api/tenant-public/${tenantSlug}/catalog/preview`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ form: f }),
        });
        if (!res.ok) { await loadFallback(); return; }
        const data = await res.json();
        if (!cancelled) setCatalog(data);
      } catch { await loadFallback(); }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fJson, tenantSlug, authUser]);

  // Latest preview payload, read synchronously when answering a "ready" so a
  // re-announced handshake always gets a fresh config even if React state hasn't
  // changed since the last post.
  const previewPayload = useRef({ catalog: null, step: previewStep, sample });
  previewPayload.current = { catalog, step: previewStep, sample };
  function postPreviewConfig() {
    const { catalog: c, step, sample: s } = previewPayload.current;
    if (!c) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "kyoria-preview-config", catalog: c, step, sample: s },
      window.location.origin
    );
  }

  // Handshake: the harness re-announces "ready" until it receives a config. We
  // answer EVERY "ready" by posting the current config directly (not via a state
  // effect), so no config is ever lost to a mount-order race between the two frames.
  useEffect(() => {
    function onMsg(e) {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === "kyoria-preview-ready") {
        setPreviewReady(true);
        postPreviewConfig();
      }
    }
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-post on live edits (catalog re-resolved) and step/sample changes.
  useEffect(() => {
    if (!previewReady) return;
    postPreviewConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewReady, catalog, previewStep, sample]);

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
          display: x.type === "select" ? (x.display === "dropdown" ? "dropdown" : "options") : undefined,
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

  const frameW = DEVICE_WIDTHS[device];

  return (
    <div className="fixed inset-0 z-[2000] flex flex-col" style={{ background: "#F3F5F8" }}>
      {/* Persistent editor header */}
      <div className="flex items-center gap-3 px-3 sm:px-5 border-b border-gray-200 bg-white flex-shrink-0"
        style={{ height: 60, paddingTop: "env(safe-area-inset-top)" }}>
        <button onClick={onClose}
          className="inline-flex items-center gap-1.5 h-10 px-2.5 rounded-lg text-[#475569] hover:bg-gray-100 text-[13px] font-semibold flex-shrink-0">
          <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
          <span className="hidden sm:inline">Booking Forms</span>
        </button>
        <div className="min-w-0 flex-1 flex items-center gap-2.5">
          <h2 className="font-semibold text-[#0F172A] text-[15px] truncate">{f.name.trim() || (form ? "Edit form" : "New booking form")}</h2>
          <span className="inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold flex-shrink-0"
            style={{ background: f.active ? "#ECFDF5" : "#F3F4F6", color: f.active ? "#047857" : "#9CA3AF" }}>{f.active ? "Live" : "Draft"}</span>
          {dirty && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[12px] text-[#B45309] flex-shrink-0">
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#F59E0B", display: "inline-block" }} />
              Unsaved changes
            </span>
          )}
        </div>
        <button onClick={handleSave} disabled={saving || !f.name.trim() || !dirty}
          style={{ height: 40, padding: "0 18px", border: "none", background: ACCENT, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: saving || !f.name.trim() || !dirty ? "not-allowed" : "pointer", opacity: saving || !f.name.trim() || !dirty ? 0.55 : 1, flexShrink: 0 }}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>

      {/* Mobile panel switcher */}
      <div className="lg:hidden flex border-b border-gray-200 bg-white flex-shrink-0">
        {["edit", "preview"].map(t => (
          <button key={t} onClick={() => setMobileTab(t)}
            style={{ flex: 1, height: 42, border: "none", background: "transparent", borderBottom: mobileTab === t ? `2px solid ${ACCENT}` : "2px solid transparent", color: mobileTab === t ? ACCENT : "#64748B", fontSize: 13, fontWeight: 700, cursor: "pointer", textTransform: "capitalize" }}>
            {t === "edit" ? "Editor" : "Live preview"}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 flex">
        {/* ── Left settings rail ────────────────────────────────────────────── */}
        <div className={`${mobileTab === "edit" ? "flex" : "hidden"} lg:${previewFull ? "hidden" : "flex"} flex-col w-full lg:w-[360px] lg:flex-shrink-0 border-r border-gray-200 bg-[#F8FAFC] overflow-y-auto`}>
          <div style={{ padding: "16px 14px 40px" }}>

            {/* GROUP 1 — GENERAL */}
            <Group title="General" caption="Form details & publishing" open={openGroup === "general"} onToggle={() => openGrp("general", firstStep)}>
              <Section title="Form details" open={openSection === "details"} onToggle={() => openSub("details", firstStep)}>
                <div>
                  <label style={labelStyle}>Form name</label>
                  <input type="text" value={f.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Real Estate" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
                </div>
                <div style={{ marginTop: 12 }}>
                  <label style={labelStyle}>URL slug <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(optional)</span></label>
                  <input type="text" value={f.slug} onChange={e => set({ slug: e.target.value })} placeholder="auto from name" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
                </div>
                <div style={{ marginTop: 12 }}>
                  <label style={labelStyle}>Headline <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(first-screen heading override)</span></label>
                  <input type="text" value={f.headline} onChange={e => set({ headline: e.target.value })} placeholder="Leave blank for default" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
                </div>
                <div style={{ marginTop: 12 }}>
                  <label style={labelStyle}>Intro <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(first-screen subtext override)</span></label>
                  <textarea value={f.intro} onChange={e => set({ intro: e.target.value })} rows={2} placeholder="Leave blank for default" style={{ ...inputStyle, minHeight: 60, resize: "vertical" }} onFocus={focusIn} onBlur={focusOut} />
                </div>
              </Section>
              <Section title="Publishing" badge={f.active ? "Live" : "Draft"} open={openSection === "publishing"} onToggle={() => openSub("publishing", firstStep)}>
                <Row label="Form is live" hint="Off keeps the link active for you but hidden from clients">
                  <Toggle on={f.active} onChange={v => set({ active: v })} />
                </Row>
              </Section>
            </Group>

            {/* GROUP 2 — PRODUCTS & APPEARANCE */}
            <Group title="Products & appearance" caption="What this form sells and how it looks" open={openGroup === "products"} onToggle={() => openGrp("products", "services")}>
              <Section title="Product selection" open={openSection === "productsel"} onToggle={() => openSub("productsel", "services")}>
                <Row label="Packages"><Toggle on={f.show.packages} onChange={v => setShow("packages", v)} /></Row>
                <Row label="Services"><Toggle on={f.show.services} onChange={v => setShow("services", v)} /></Row>
                <Row label="Add-ons"><Toggle on={f.show.addons} onChange={v => setShow("addons", v)} /></Row>
                <Row label="Retainers" hint="This form’s Retainers toggle is the single source of truth for whether retainers appear."><Toggle on={f.show.retainers} onChange={v => setShow("retainers", v)} /></Row>
              </Section>
              <Section title="Categories" open={openSection === "categories"} onToggle={() => openSub("categories", "services")}>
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
              </Section>
              <Section title="Storefront layout" open={openSection === "layout"} onToggle={() => openSub("layout", "services")}>
                <Seg value={f.appearance.mode}
                  onChange={m => setAppr({ mode: m })}
                  options={[{ value: "inherit", label: "Account default" }, { value: "custom", label: "Customize for this form" }]} />
                {f.appearance.mode === "inherit" ? (
                  <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "#9CA3AF" }}>
                    Using your account storefront defaults. Switch to “Customize” to override layout and merchandising for this form only.
                  </p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 16 }}>
                    <div>
                      <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 600, color: "#0F172A" }}>Content width</p>
                      <VisualWidth value={f.appearance.contentWidth} onChange={v => setAppr({ contentWidth: v })}
                        options={[{ v: 900, label: "Narrow", frac: 0.5 }, { v: 1200, label: "Default", frac: 0.72 }, { v: 1440, label: "Wide", frac: 0.88 }, { v: "full", label: "Full", frac: 1 }]} />
                    </div>
                    <div>
                      <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 600, color: "#0F172A" }}>Package columns</p>
                      <VisualColumns value={f.appearance.packageColumns} onChange={v => setAppr({ packageColumns: v })} options={[2, 3, 4]} />
                    </div>
                    <div>
                      <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 600, color: "#0F172A" }}>Service columns</p>
                      <VisualColumns value={f.appearance.serviceColumns} onChange={v => setAppr({ serviceColumns: v })} options={[2, 3, 4]} />
                    </div>
                    <div>
                      <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 600, color: "#0F172A" }}>Image ratio</p>
                      <VisualRatio value={f.appearance.imageRatio} onChange={v => setAppr({ imageRatio: v })}
                        options={[{ v: "16/9", label: "16:9" }, { v: "4/3", label: "4:3" }, { v: "1/1", label: "1:1" }, { v: "21/9", label: "21:9" }]} />
                    </div>
                    <div>
                      <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 600, color: "#0F172A" }}>Image placement</p>
                      <Seg value={f.appearance.imagePlacement} onChange={v => setAppr({ imagePlacement: v })}
                        options={[{ value: "edge", label: "Edge to edge" }, { value: "inset", label: "Inset" }]} />
                    </div>
                  </div>
                )}
              </Section>
              {f.appearance.mode === "custom" && (
                <Section title="Package & service cards" open={openSection === "cards"} onToggle={() => openSub("cards", "services")}>
                  <Row label="Group services by category"><Toggle on={f.appearance.grouping} onChange={v => setAppr({ grouping: v })} /></Row>
                  <Row label="Show product descriptions"><Toggle on={f.appearance.showDescriptions} onChange={v => setAppr({ showDescriptions: v })} /></Row>
                  <Row label="Show featured badges"><Toggle on={f.appearance.featuredBadges} onChange={v => setAppr({ featuredBadges: v })} /></Row>
                  <Row label="Sticky order summary"><Toggle on={f.appearance.stickySummary} onChange={v => setAppr({ stickySummary: v })} /></Row>
                  <Row label="Show “Save $X vs à la carte” callout" hint="Highlights package savings on package cards"><Toggle on={f.appearance.showSavings} onChange={v => setAppr({ showSavings: v })} /></Row>
                  <Row label="Show photos on product cards"><Toggle on={f.appearance.showPackageImages} onChange={v => setAppr({ showPackageImages: v })} /></Row>
                  <Row label="Expand services by default" hint="Off = services start collapsed under their categories"><Toggle on={f.appearance.servicesExpanded} onChange={v => setAppr({ servicesExpanded: v })} /></Row>
                </Section>
              )}
              <Section title="Package benefits" badge={f.packageBenefits.enabled ? "On" : undefined} open={openSection === "benefits"} onToggle={() => openSub("benefits", "services")}>
                <Row label="Show a “complimentary with every package” strip" hint="Shown below the package grid, above recommended services. Only list perks that genuinely apply to every package. Informational only — it never adds charges, cart items or scheduling.">
                  <Toggle on={f.packageBenefits.enabled} onChange={v => setBenefits({ enabled: v })} />
                </Row>
                {f.packageBenefits.enabled && (
                  <div style={{ marginTop: 12 }}>
                    <div>
                      <label style={labelStyle}>Section heading</label>
                      <input type="text" value={f.packageBenefits.heading} onChange={e => setBenefits({ heading: e.target.value })} placeholder="Complimentary with every package" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
                    </div>
                    <div style={{ marginTop: 12 }}>
                      <label style={labelStyle}>Subtitle <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(optional)</span></label>
                      <input type="text" value={f.packageBenefits.subtitle} onChange={e => setBenefits({ subtitle: e.target.value })} placeholder="More value. Every listing. At no additional cost." style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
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
                          <div style={{ width: benefitPreview === "mobile" ? 300 : "100%", maxWidth: "100%", background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12, padding: benefitPreview === "mobile" ? 16 : 20 }}>
                            {f.packageBenefits.heading && <div style={{ fontSize: 15, fontWeight: 600, color: "#111827", textAlign: "center" }}>{f.packageBenefits.heading}</div>}
                            {f.packageBenefits.subtitle && <div style={{ fontSize: 12, color: "#6B7280", textAlign: "center", marginTop: 4 }}>{f.packageBenefits.subtitle}</div>}
                            <div style={{ display: "grid", gridTemplateColumns: benefitPreview === "mobile" ? "repeat(2,1fr)" : "repeat(3,1fr)", gap: 14, marginTop: 14 }}>
                              {f.packageBenefits.items.filter(b => b.title || b.description).map(b => (
                                <div key={b.id} style={{ display: "flex", gap: 9, alignItems: "flex-start" }}>
                                  <span style={{ color: ACCENT, flexShrink: 0, display: "inline-flex", marginTop: 1 }}><BenefitIcon icon={b.icon} size={22} /></span>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: "#111827", lineHeight: 1.3 }}>{b.title}</div>
                                    {b.description && <div style={{ fontSize: 11, color: "#6B7280", marginTop: 2, lineHeight: 1.4 }}>{b.description}</div>}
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
              </Section>
            </Group>

            {/* GROUP 3 — BOOKING DETAILS */}
            <Group title="Booking details" caption="Property, questions & scheduling" open={openGroup === "details-g"} onToggle={() => openGrp("details-g", f.steps.property !== false ? "property" : "schedule")}>
              <Section title="Property info" badge="Step" optional enabled={f.steps.property} onToggleEnabled={v => setStep("property", v)}
                open={openSection === "property"} onToggle={() => openSub("property", "property")}>
                <Row label="Require property address" hint="Make the address mandatory to continue">
                  <Toggle on={f.propertyRequired} onChange={v => set({ propertyRequired: v })} />
                </Row>
                <Row label="Ask for square footage first" hint="Off = clients see packages right away (as “From $…”); size is still collected on this step">
                  <Toggle on={f.requireSqft} onChange={v => set({ requireSqft: v })} />
                </Row>
                <BoolField label="Ask for APN / Land Parcel number" hint="Adds an optional Assessor’s Parcel Number field to the property step" value={f.enableApn} onChange={v => set({ enableApn: v })} globalVal={gEnableApn} />
                <BoolField label="Require address in a service zone" hint="Validates the address against your Service Areas and blocks out-of-zone bookings" value={f.requireServiceArea} onChange={v => set({ requireServiceArea: v })} globalVal={gRequireZone} />
                {(f.requireServiceArea === true || (f.requireServiceArea == null && gRequireZone)) && !hasServiceZones && (
                  <div style={{ marginTop: 10, padding: "10px 12px", background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 10 }}>
                    <p style={{ margin: 0, fontSize: 12.5, color: "#92400E" }}>
                      Service-zone validation is on, but you haven’t drawn any service areas yet — so no address will be blocked until you add at least one zone.
                    </p>
                    <a href="/dashboard/service-areas" style={{ display: "inline-block", marginTop: 6, fontSize: 12.5, fontWeight: 700, color: ACCENT, textDecoration: "none" }}>Manage Service Areas →</a>
                  </div>
                )}
              </Section>
              <Section title="Custom questions" badge={f.customFields.length ? String(f.customFields.length) : undefined} open={openSection === "questions"} onToggle={() => openSub("questions", "property")}>
                <p style={{ margin: "0 0 10px", fontSize: 12, color: "#9CA3AF" }}>Extra intake questions clients answer on the property step.</p>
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
                        <>
                          <input type="text" value={(field.options || []).join(", ")} onChange={e => updateField(field.id, { options: e.target.value.split(",").map(s => s.trim()) })} placeholder="Options, comma-separated" style={{ ...inputStyle, marginTop: 8 }} onFocus={focusIn} onBlur={focusOut} />
                          <div style={{ marginTop: 10 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, color: "#6B7280", marginBottom: 6 }}>Display as</div>
                            <Seg
                              value={field.display === "dropdown" ? "dropdown" : "options"}
                              onChange={v => updateField(field.id, { display: v })}
                              options={[{ value: "options", label: "Visible options" }, { value: "dropdown", label: "Dropdown" }]}
                            />
                            <p style={{ margin: "6px 0 0", fontSize: 11.5, color: "#9CA3AF" }}>
                              Visible options show one-click buttons — best for short choice lists. Dropdown keeps a compact menu.
                            </p>
                          </div>
                        </>
                      )}
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 7, marginTop: 10, fontSize: 13, color: "#4B5261", cursor: "pointer" }}>
                        <input type="checkbox" checked={!!field.required} onChange={e => updateField(field.id, { required: e.target.checked })} style={{ width: 17, height: 17 }} />
                        Required
                      </label>
                    </div>
                  ))}
                </div>
              </Section>
              <Section title="Scheduling" badge="Step" optional enabled={f.steps.schedule} onToggleEnabled={v => setStep("schedule", v)}
                open={openSection === "scheduling"} onToggle={() => openSub("scheduling", "schedule")}>
                <p style={{ margin: "0 0 4px", fontSize: 12.5, color: "#9CA3AF" }}>Availability, lead time and working days follow your account scheduling rules in Settings → Scheduling &amp; policies.</p>
                <BoolField label="Require approval for the chosen time" hint="On = the slot is a request you confirm. Off = instant booking at the selected time." value={f.requireScheduleApproval} onChange={v => set({ requireScheduleApproval: v })} globalVal={gSchedApproval} />
              </Section>
            </Group>

            {/* GROUP 4 — CHECKOUT & WORKFLOW */}
            <Group title="Checkout & workflow" caption="Payment, agreements & automation" open={openGroup === "checkout-g"} onToggle={() => openGrp("checkout-g", "checkout")}>
              <Section title="Payment" open={openSection === "payment"} onToggle={() => openSub("payment", "checkout")}>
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
              </Section>
              <Section title="Service agreements" open={openSection === "agreement"} onToggle={() => openSub("agreement", "checkout")}>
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
              </Section>
              <Section title="Tipping" badge={f.tipsEnabled != null ? (f.tipsEnabled ? "On" : "Off") : undefined} open={openSection === "tipping"} onToggle={() => openSub("tipping", "checkout")}>
                <BoolField label="Offer an optional tip at checkout" hint="Shows a tip selector before payment. Available only when the form collects payment." value={f.tipsEnabled} onChange={v => set({ tipsEnabled: v })} globalVal={gTips} />
              </Section>
              <Section title="Reassurance lines" open={openSection === "reassurance"} onToggle={() => openSub("reassurance", "checkout")}>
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
              </Section>
              <Section title="Confirmation" open={openSection === "confirmation"} onToggle={() => openSub("confirmation", "confirmation")}>
                <p style={{ margin: 0, fontSize: 12.5, color: "#6B7280", lineHeight: 1.5 }}>
                  After a successful booking, clients see the confirmation screen with their summary and next steps. Preview it on the right. The messaging follows your account confirmation &amp; notification settings in Settings.
                </p>
              </Section>
              <Section title="Property preparation guide" badge={f.prepGuide.enabled ? "On" : undefined} open={openSection === "prepguide"} onToggle={() => openSub("prepguide", "confirmation")}>
                <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "#6B7280", lineHeight: 1.5 }}>
                  Optionally give clients a link (PDF or web page) that helps them get the property camera-ready. Shown on the confirmation page and in the customer confirmation email only when enabled.
                </p>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "11px 0", borderBottom: "1px solid #F3F4F6" }}>
                  <div style={{ minWidth: 0 }}>
                    <p style={{ margin: 0, fontSize: 13.5, fontWeight: 500, color: "#0F172A" }}>Show a property preparation guide after booking</p>
                    <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9CA3AF" }}>Clients see a button linking to the guide you provide below.</p>
                  </div>
                  <Toggle on={f.prepGuide.enabled} onChange={v => setPrepGuide({ enabled: v })} />
                </div>
                {f.prepGuide.enabled && (
                  <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
                    <label style={{ display: "block" }}>
                      <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>Guide link (PDF or URL)</span>
                      <input type="url" value={f.prepGuide.url} onChange={e => setPrepGuide({ url: e.target.value })} placeholder="https://…" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
                    </label>
                    <label style={{ display: "block" }}>
                      <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>Button label (optional)</span>
                      <input type="text" value={f.prepGuide.label} onChange={e => setPrepGuide({ label: e.target.value })} placeholder="View Property Preparation Guide" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
                    </label>
                    <label style={{ display: "block" }}>
                      <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>Short description (optional)</span>
                      <textarea value={f.prepGuide.description} onChange={e => setPrepGuide({ description: e.target.value })} rows={2} placeholder="A quick checklist to get your property photo-ready." style={{ ...inputStyle, minHeight: 60, resize: "vertical" }} onFocus={focusIn} onBlur={focusOut} />
                    </label>
                    {!/^https?:\/\//i.test(f.prepGuide.url.trim()) && f.prepGuide.url.trim() && (
                      <p style={{ margin: 0, fontSize: 12, color: "#DC2626" }}>Enter a full URL starting with http:// or https://</p>
                    )}
                  </div>
                )}
              </Section>
              <Section title="Post-booking automation" badge="Advanced" open={openSection === "postbooking"} onToggle={() => openSub("postbooking", "checkout")}>
                <BoolField label="Create a listing workspace automatically" hint="On = each new booking opens its own listing workspace right away. Off = promote bookings to listings manually. (Existing manual promotion always stays available.)" value={f.autoConvertToListing} onChange={v => set({ autoConvertToListing: v })} globalVal={gAutoConvert} />
              </Section>
            </Group>

            {/* GROUP 5 — SHARE & EMBED */}
            <Group title="Share & embed" caption="Booking URL & website embed" open={openGroup === "share"} onToggle={() => openGrp("share")}>
              {savedSlug ? (
                <>
                  <Section title="Booking URL" open={openSection === "url"} onToggle={() => openSub("url")}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <code style={{ flex: "1 1 220px", minWidth: 0, fontSize: 12.5, color: "#475569", background: "#F7F9FB", border: "1px solid #E9ECF0", borderRadius: 8, padding: "9px 11px", overflowX: "auto", whiteSpace: "nowrap" }}>{shareUrl}</code>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button type="button" onClick={copyShare} style={{ ...shareBtn, color: copied ? "#047857" : "#475569" }}>{copied ? "Copied!" : "Copy link"}</button>
                        <a href={shareUrl} target="_blank" rel="noreferrer" style={shareBtn}>Open ↗</a>
                      </div>
                    </div>
                  </Section>
                  <Section title="Embed code" open={openSection === "embed"} onToggle={() => openSub("embed")}>
                    <p style={{ fontSize: 12, color: "#9CA3AF", margin: "0 0 8px" }}>Paste this snippet anywhere. The header and navigation are hidden inside the iframe.</p>
                    <pre style={{ fontSize: 11.5, background: "#F8FAFC", border: "1px solid #E9ECF0", borderRadius: 9, padding: 12, color: "#475569", lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0 }}>{embedSnippet}</pre>
                    <button type="button" onClick={copyEmbed} style={{ marginTop: 10, minHeight: 40, padding: "0 14px", border: "none", background: ACCENT, color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>{copiedEmbed ? "Embed code copied!" : "Copy embed code"}</button>
                  </Section>
                </>
              ) : (
                <p style={{ margin: "8px 0 0", fontSize: 13, color: "#6B7280" }}>Save this form to get its shareable link and embed code.</p>
              )}
            </Group>

          </div>
        </div>

        {/* ── Right live-preview panel ──────────────────────────────────────── */}
        <div className={`${mobileTab === "preview" ? "flex" : "hidden"} lg:flex flex-1 min-w-0 flex-col bg-[#EEF1F5]`}>
          {/* Preview toolbar */}
          <div className="flex items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-gray-200 bg-white flex-wrap flex-shrink-0">
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "#9CA3AF" }}>Preview</span>
            {/* Step selector */}
            <div style={{ display: "inline-flex", background: "#F1F5F9", borderRadius: 8, padding: 3, gap: 2, flexWrap: "wrap" }}>
              {availableSteps.map(s => (
                <button key={s} type="button" onClick={() => setPreviewStep(s)}
                  style={{ border: "none", background: previewStep === s ? ACCENT : "transparent", color: previewStep === s ? "#fff" : "#64748B", fontSize: 12, fontWeight: 600, padding: "5px 10px", borderRadius: 6, cursor: "pointer" }}>{STEP_LABELS[s]}</button>
              ))}
            </div>
            <div className="flex-1" />
            {/* Sample property inputs (admin-only; never shown to customers) */}
            <div className="hidden sm:flex items-center gap-1.5">
              <input type="number" min={0} value={sample.squareFootage}
                onChange={e => setSample(s => ({ ...s, squareFootage: e.target.value === "" ? "" : Number(e.target.value) }))}
                title="Sample square footage (for tier-based pricing)"
                style={{ width: 92, height: 32, padding: "0 8px", fontSize: 12.5, border: "1px solid #E9ECF0", borderRadius: 8, outline: "none", color: "#0F172A" }} />
              <span style={{ fontSize: 12, color: "#9CA3AF" }}>sqft</span>
            </div>
            {/* Device controls */}
            <div style={{ display: "inline-flex", background: "#F1F5F9", borderRadius: 8, padding: 3, gap: 2 }}>
              {["desktop", "tablet", "mobile"].map(d => (
                <button key={d} type="button" onClick={() => setDevice(d)}
                  style={{ border: "none", background: device === d ? "#fff" : "transparent", color: device === d ? ACCENT : "#64748B", fontSize: 12, fontWeight: 600, padding: "5px 10px", borderRadius: 6, cursor: "pointer", textTransform: "capitalize", boxShadow: device === d ? "0 1px 2px rgba(0,0,0,0.08)" : "none" }}>{d}</button>
              ))}
            </div>
            <button type="button" onClick={() => setPreviewFull(v => !v)} title="Toggle full-width preview"
              className="hidden lg:inline-flex"
              style={{ height: 32, padding: "0 10px", border: "1px solid #E9ECF0", background: previewFull ? ACCENT_SOFT : "#fff", color: previewFull ? ACCENT : "#64748B", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
              {previewFull ? "Show editor" : "Full screen"}
            </button>
          </div>

          {/* Guarded-preview banner */}
          <div style={{ padding: "6px 14px", background: "#FFF7ED", borderBottom: "1px solid #FED7AA", fontSize: 11.5, color: "#9A3412", textAlign: "center", flexShrink: 0 }}>
            Interactive preview — real products &amp; pricing. Nothing here creates bookings, charges, invoices, listings or notifications.
          </div>

          {/* The real booking form, in guarded preview mode */}
          <div className="flex-1 min-h-0 overflow-auto" style={{ padding: frameW ? 20 : 0, display: "flex", justifyContent: "center" }}>
            <div style={{ width: frameW ? frameW : "100%", maxWidth: "100%", height: "100%", background: "#fff", borderRadius: frameW ? 14 : 0, overflow: "hidden", boxShadow: frameW ? "0 8px 30px rgba(15,23,42,0.12)" : "none", flexShrink: 0 }}>
              {tenantSlug ? (
                <iframe
                  ref={iframeRef}
                  src={`${origin}/${tenantSlug}/book/preview${savedSlug ? `?form=${encodeURIComponent(savedSlug)}` : ""}`}
                  title="Booking form preview"
                  style={{ width: "100%", height: "100%", border: "none", display: "block" }}
                />
              ) : (
                <div style={{ padding: 40, textAlign: "center", color: "#9CA3AF", fontSize: 13 }}>Save your account to preview this form.</div>
              )}
            </div>
          </div>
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

// ── Page ────────────────────────────────────────────────────────────────────
export default function BookingForms() {
  const [forms, setForms] = useState([]);
  const [tenant, setTenant] = useState(null);
  const [hasZones, setHasZones] = useState(false);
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
    const [formsRes, tenantRes, zonesRes] = await Promise.all([
      fetch("/api/dashboard/forms", { headers: h }),
      fetch("/api/dashboard/tenant", { headers: h }),
      fetch("/api/dashboard/service-areas", { headers: h }).catch(() => null),
    ]);
    if (formsRes.ok) { const d = await formsRes.json(); setForms(d.forms || []); }
    if (tenantRes.ok) { const d = await tenantRes.json(); setTenant(d.tenant || null); }
    if (zonesRes && zonesRes.ok) { const d = await zonesRes.json().catch(() => ({})); setHasZones(Array.isArray(d.zones) && d.zones.length > 0); }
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
          <p style={{ fontSize: 13.5, color: "#6B7280", marginTop: 4, maxWidth: 560 }}>Separate booking flows — each with its own link, products, questions, and payment rules. Edit any form in a full-page workspace with a live preview of the real customer booking form beside it.</p>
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
                    <code style={{ fontSize: 12, color: "#475569", background: "#F7F9FB", border: "1px solid #E9ECF0", borderRadius: 8, padding: "6px 10px", maxWidth: "100%", overflowX: "auto", whiteSpace: "nowrap" }}>{formUrl(form)}</code>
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
        <FormEditor form={editing} categories={categories} tenantSlug={tenant?.slug} origin={origin} tenantConfig={tenant?.bookingConfig} hasServiceZones={hasZones} onSave={saveForm} onClose={() => setEditing(undefined)} />
      )}
      {catsOpen && (
        <CategoriesModal categories={categories} onSave={saveCategories} onClose={() => setCatsOpen(false)} />
      )}
    </div>
  );
}
