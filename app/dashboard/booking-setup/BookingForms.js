"use client";

import { useEffect, useState, useRef } from "react";
import { auth } from "@/lib/firebase";
import { useDashboardPermissions } from "@/lib/dashboardPermissions";

// ── Shared field styles ─────────────────────────────────────────────────────
const labelStyle = { fontSize: 11.5, fontWeight: 600, color: "#0F172A", display: "block", marginBottom: 5 };
const inputStyle = {
  width: "100%", minHeight: 38, padding: "8px 12px", fontSize: 13,
  border: "1px solid #E9ECF0", borderRadius: 9, outline: "none",
  background: "#fff", color: "#0F172A", fontFamily: "inherit", boxSizing: "border-box",
};
function focusIn(e) { e.target.style.borderColor = "#3486cf"; e.target.style.boxShadow = "0 0 0 3px rgba(52,134,207,0.12)"; }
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
      style={{
        width: 38, height: 22, borderRadius: 99, border: "none", padding: 0, cursor: disabled ? "not-allowed" : "pointer",
        background: on ? "#3486cf" : "#D1D5DB", position: "relative", transition: "background 0.15s", flexShrink: 0, opacity: disabled ? 0.5 : 1,
      }}>
      <span style={{
        position: "absolute", top: 2, left: on ? 18 : 2, width: 18, height: 18, borderRadius: "50%",
        background: "#fff", transition: "left 0.15s", boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
      }} />
    </button>
  );
}

function Row({ label, hint, children }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "10px 0", borderBottom: "1px solid #F3F4F6" }}>
      <div>
        <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: "#0F172A" }}>{label}</p>
        {hint && <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "#9CA3AF" }}>{hint}</p>}
      </div>
      {children}
    </div>
  );
}

// ── Form editor modal ─────────────────────────────────────────────────────────
function FormModal({ form, categories, onSave, onClose }) {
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
  }));
  const [saving, setSaving] = useState(false);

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

  // Custom fields
  function addField() {
    setF(prev => ({ ...prev, customFields: [...prev.customFields, { id: newId(), label: "", type: "text", required: false, options: [] }] }));
  }
  function updateField(id, patch) {
    setF(prev => ({ ...prev, customFields: prev.customFields.map(x => x.id === id ? { ...x, ...patch } : x) }));
  }
  function removeField(id) {
    setF(prev => ({ ...prev, customFields: prev.customFields.filter(x => x.id !== id) }));
  }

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

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 2000, display: "flex", alignItems: "flex-start", justifyContent: "center", background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)", padding: "32px 16px", overflowY: "auto" }}>
      <div style={{ position: "fixed", inset: 0 }} onClick={onClose} />
      <div className="relative" style={{ background: "#fff", borderRadius: 18, width: "100%", maxWidth: 560, boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)", marginBottom: 32 }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #E9ECF0", display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0, background: "#fff", borderRadius: "18px 18px 0 0", zIndex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#0F172A" }}>{form ? "Edit Form" : "New Booking Form"}</h2>
          <button onClick={onClose} style={{ width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 7, border: "none", background: "transparent", cursor: "pointer", fontSize: 18, color: "#9CA3AF", lineHeight: 1 }}>×</button>
        </div>

        <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 18 }}>
          {/* Basics */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label style={labelStyle}>Form Name</label>
              <input type="text" value={f.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Real Estate" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
            </div>
            <div>
              <label style={labelStyle}>URL Slug <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(optional)</span></label>
              <input type="text" value={f.slug} onChange={e => set({ slug: e.target.value })} placeholder="auto from name" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
            </div>
          </div>

          <div>
            <label style={labelStyle}>Headline <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(step-1 heading override)</span></label>
            <input type="text" value={f.headline} onChange={e => set({ headline: e.target.value })} placeholder="Leave blank for default" style={inputStyle} onFocus={focusIn} onBlur={focusOut} />
          </div>
          <div>
            <label style={labelStyle}>Intro <span style={{ color: "#9CA3AF", fontWeight: 400 }}>(step-1 subtext override)</span></label>
            <textarea value={f.intro} onChange={e => set({ intro: e.target.value })} rows={2} placeholder="Leave blank for default" style={{ ...inputStyle, resize: "vertical" }} onFocus={focusIn} onBlur={focusOut} />
          </div>

          {/* Categories */}
          <div>
            <label style={labelStyle}>Product Categories</label>
            <p style={{ fontSize: 11.5, color: "#9CA3AF", margin: "0 0 8px" }}>Choose which categories appear in this form. Leave all unchecked to show the whole catalog. When you pick one or more, only products tagged with those categories appear (untagged products are hidden).</p>
            {categories.length === 0 ? (
              <p style={{ fontSize: 12, color: "#9CA3AF", fontStyle: "italic" }}>No categories yet — add them from “Manage Categories”, then tag products in Products.</p>
            ) : (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {categories.map(c => {
                  const on = f.categoryKeys.includes(c.key);
                  return (
                    <button key={c.key} type="button" onClick={() => toggleCategory(c.key)}
                      style={{ height: 32, padding: "0 12px", borderRadius: 99, border: "1px solid", borderColor: on ? "#3486cf" : "#E9ECF0", background: on ? "#3486cf" : "#fff", color: on ? "#fff" : "#4B5261", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
                      {c.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Product type toggles */}
          <div>
            <label style={labelStyle}>Show Product Types</label>
            <Row label="Packages"><Toggle on={f.show.packages} onChange={v => setShow("packages", v)} /></Row>
            <Row label="Services"><Toggle on={f.show.services} onChange={v => setShow("services", v)} /></Row>
            <Row label="Add-ons"><Toggle on={f.show.addons} onChange={v => setShow("addons", v)} /></Row>
            <Row label="Retainers"><Toggle on={f.show.retainers} onChange={v => setShow("retainers", v)} /></Row>
          </div>

          {/* Pricing gate */}
          <div>
            <label style={labelStyle}>Pricing</label>
            <Row label="Ask for square footage first" hint="Off = clients see packages right away (shown as “From $…”); size is collected on the property step">
              <Toggle on={f.requireSqft} onChange={v => set({ requireSqft: v })} />
            </Row>
          </div>

          {/* Steps */}
          <div>
            <label style={labelStyle}>Booking Steps</label>
            <p style={{ fontSize: 11.5, color: "#9CA3AF", margin: "0 0 4px" }}>Review and payment always run. Turn off any optional step this form doesn’t need.</p>
            <Row label="Property details" hint="Address / square footage step"><Toggle on={f.steps.property} onChange={v => setStep("property", v)} /></Row>
            {f.steps.property && (
              <Row label="Require property address" hint="Make the address mandatory"><Toggle on={f.propertyRequired} onChange={v => set({ propertyRequired: v })} /></Row>
            )}
            <Row label="Schedule" hint="Date & time selection"><Toggle on={f.steps.schedule} onChange={v => setStep("schedule", v)} /></Row>
          </div>

          {/* Custom fields */}
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
              <label style={{ ...labelStyle, marginBottom: 0 }}>Custom Intake Fields</label>
              <button type="button" onClick={addField} style={{ fontSize: 12, fontWeight: 600, color: "#3486cf", background: "none", border: "none", cursor: "pointer" }}>+ Add field</button>
            </div>
            {f.customFields.length === 0 && <p style={{ fontSize: 12, color: "#9CA3AF", fontStyle: "italic", margin: 0 }}>No custom fields. Add questions clients answer during booking.</p>}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {f.customFields.map(field => (
                <div key={field.id} style={{ border: "1px solid #E9ECF0", borderRadius: 10, padding: 12, background: "#FAFBFC" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                    <input type="text" value={field.label} onChange={e => updateField(field.id, { label: e.target.value })} placeholder="Question label" style={{ ...inputStyle, flex: 1 }} onFocus={focusIn} onBlur={focusOut} />
                    <select value={field.type} onChange={e => updateField(field.id, { type: e.target.value })} style={{ ...inputStyle, width: 130, flexShrink: 0 }} onFocus={focusIn} onBlur={focusOut}>
                      {FIELD_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                    <button type="button" onClick={() => removeField(field.id)} style={{ width: 38, height: 38, flexShrink: 0, border: "1px solid #E9ECF0", background: "#fff", borderRadius: 9, cursor: "pointer", color: "#DC2626", fontSize: 16 }}>×</button>
                  </div>
                  {field.type === "select" && (
                    <input type="text" value={(field.options || []).join(", ")} onChange={e => updateField(field.id, { options: e.target.value.split(",").map(s => s.trim()) })} placeholder="Options, comma-separated" style={{ ...inputStyle, marginTop: 8 }} onFocus={focusIn} onBlur={focusOut} />
                  )}
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 12, color: "#4B5261", cursor: "pointer" }}>
                    <input type="checkbox" checked={!!field.required} onChange={e => updateField(field.id, { required: e.target.checked })} />
                    Required
                  </label>
                </div>
              ))}
            </div>
          </div>

          {/* Agreement */}
          <div>
            <label style={labelStyle}>Service Agreement</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              {[
                { value: "tenant", label: "Use default", desc: "Account agreement" },
                { value: "custom", label: "Custom", desc: "This form’s text" },
                { value: "none", label: "None", desc: "No agreement" },
              ].map(opt => {
                const on = f.agreement.mode === opt.value;
                return (
                  <button key={opt.value} type="button" onClick={() => set({ agreement: { ...f.agreement, mode: opt.value } })}
                    style={{ padding: 10, borderRadius: 9, textAlign: "left", cursor: "pointer", border: on ? "1.5px solid #3486cf" : "1.5px solid #E9ECF0", background: on ? "#EEF4FA" : "#fff" }}>
                    <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: on ? "#0F172A" : "#6B7280" }}>{opt.label}</p>
                    <p style={{ margin: "2px 0 0", fontSize: 11, color: "#9CA3AF" }}>{opt.desc}</p>
                  </button>
                );
              })}
            </div>
            {f.agreement.mode === "custom" && (
              <textarea value={f.agreement.text} onChange={e => set({ agreement: { ...f.agreement, text: e.target.value } })} rows={4} placeholder="Agreement text clients must accept" style={{ ...inputStyle, marginTop: 8, resize: "vertical" }} onFocus={focusIn} onBlur={focusOut} />
            )}
          </div>

          {/* Payment */}
          <div>
            <label style={labelStyle}>Payment Requirement</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {[
                { value: "default", label: "Use account default", desc: "Settings → Booking" },
                { value: "deposit", label: "Deposit", desc: "Pay a % upfront" },
                { value: "full", label: "Pay in full", desc: "Full amount now" },
                { value: "none", label: "No payment", desc: "Request only" },
              ].map(opt => {
                const on = f.payment.mode === opt.value;
                return (
                  <button key={opt.value} type="button" onClick={() => set({ payment: { ...f.payment, mode: opt.value } })}
                    style={{ padding: 10, borderRadius: 9, textAlign: "left", cursor: "pointer", border: on ? "1.5px solid #3486cf" : "1.5px solid #E9ECF0", background: on ? "#EEF4FA" : "#fff" }}>
                    <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: on ? "#0F172A" : "#6B7280" }}>{opt.label}</p>
                    <p style={{ margin: "2px 0 0", fontSize: 11, color: "#9CA3AF" }}>{opt.desc}</p>
                  </button>
                );
              })}
            </div>
            {f.payment.mode === "default" && (
              <p style={{ margin: "8px 0 0", fontSize: 11.5, color: "#9CA3AF" }}>
                Inherits the deposit &amp; payment rules from Settings → Booking &amp; deposit. Change them in one place and every form using the default follows.
              </p>
            )}
            {f.payment.mode === "deposit" && (
              <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8 }}>
                <input type="number" min={1} max={100} value={f.payment.depositPercent} onChange={e => set({ payment: { ...f.payment, depositPercent: e.target.value } })} style={{ ...inputStyle, width: 90 }} onFocus={focusIn} onBlur={focusOut} />
                <span style={{ fontSize: 13, color: "#6B7280" }}>% deposit collected at booking</span>
              </div>
            )}
          </div>
        </div>

        <div style={{ padding: "14px 20px", borderTop: "1px solid #E9ECF0", display: "flex", justifyContent: "flex-end", gap: 8, position: "sticky", bottom: 0, background: "#fff", borderRadius: "0 0 18px 18px" }}>
          <button onClick={onClose} style={{ height: 38, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>Cancel</button>
          <button onClick={handleSave} disabled={saving || !f.name.trim()} style={{ height: 38, padding: "0 18px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: saving || !f.name.trim() ? "not-allowed" : "pointer", opacity: saving || !f.name.trim() ? 0.6 : 1 }}>{saving ? "Saving…" : "Save Form"}</button>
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
    <div style={{ position: "fixed", inset: 0, zIndex: 2100, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(15,23,42,0.45)", backdropFilter: "blur(2px)", padding: "0 16px" }}>
      <div style={{ position: "absolute", inset: 0 }} onClick={onClose} />
      <div className="relative" style={{ background: "#fff", borderRadius: 18, width: "100%", maxWidth: 440, boxShadow: "0 24px 64px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.05)" }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #E9ECF0", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#0F172A" }}>Product Categories</h2>
          <button onClick={onClose} style={{ width: 28, height: 28, border: "none", background: "transparent", cursor: "pointer", fontSize: 18, color: "#9CA3AF" }}>×</button>
        </div>
        <div style={{ padding: "18px 20px" }}>
          <p style={{ fontSize: 12, color: "#6B7280", margin: "0 0 12px" }}>Categories group products so a form can show just the relevant ones. Tag products in <strong>Products</strong>.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
            {list.length === 0 && <p style={{ fontSize: 12.5, color: "#9CA3AF", fontStyle: "italic", margin: 0 }}>No categories yet.</p>}
            {list.map(c => (
              <div key={c.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", border: "1px solid #E9ECF0", borderRadius: 9 }}>
                <div>
                  <span style={{ fontSize: 13, fontWeight: 500, color: "#0F172A" }}>{c.label}</span>
                  <span style={{ fontSize: 11, color: "#9CA3AF", marginLeft: 8 }}>{c.key}</span>
                </div>
                <button onClick={() => remove(c.key)} style={{ border: "none", background: "transparent", cursor: "pointer", color: "#DC2626", fontSize: 16 }}>×</button>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input type="text" value={newLabel} onChange={e => setNewLabel(e.target.value)} onKeyDown={e => { if (e.key === "Enter") add(); }} placeholder="New category name" style={{ ...inputStyle, flex: 1 }} onFocus={focusIn} onBlur={focusOut} />
            <button onClick={add} style={{ height: 38, padding: "0 14px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Add</button>
          </div>
        </div>
        <div style={{ padding: "14px 20px", borderTop: "1px solid #E9ECF0", display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={onClose} style={{ height: 38, padding: "0 16px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>Cancel</button>
          <button onClick={handleSave} disabled={saving} style={{ height: 38, padding: "0 18px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.6 : 1 }}>{saving ? "Saving…" : "Save"}</button>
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

  // The form the client/agent portal's "Book New Shoot" button routes to. Lets
  // the tenant put their niche's form (e.g. a size-priced real-estate form that
  // collects square footage) in front of agents, instead of the generic catalog.
  async function savePortalForm(slug) {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/dashboard/tenant", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ portalBookingFormSlug: slug || "" }),
    });
    if (res.ok) { await loadAll(); flash(slug ? "Client-portal form updated" : "Client portal set to default catalog"); }
    else { flash("Could not update client-portal form", "error"); }
  }

  function formUrl(form) { return `${origin}/${tenant?.slug || ""}/book/f/${form.slug}`; }
  function copyLink(form) {
    const url = formUrl(form);
    navigator.clipboard?.writeText(url).then(() => { setCopiedId(form.id); setTimeout(() => setCopiedId(null), 1600); }).catch(() => {});
  }

  if (loading) {
    return <div><p style={{ fontSize: 13, color: "#9CA3AF" }}>Loading…</p></div>;
  }

  return (
    <div>
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>Booking Forms</h2>
          <p style={{ fontSize: 13, color: "#6B7280", marginTop: 4 }}>Create separate booking flows — each with its own link, products, questions, and payment rules.</p>
        </div>
        {isOwnerOrAdmin && (
          <div className="flex items-center gap-2 flex-shrink-0">
            <button onClick={() => setCatsOpen(true)} style={{ height: 36, padding: "0 14px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>Manage Categories</button>
            <button onClick={() => setEditing(null)} style={{ height: 36, padding: "0 16px", border: "1px solid #3486cf", background: "#3486cf", color: "#fff", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <svg width="11" height="11" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
              New Form
            </button>
          </div>
        )}
      </div>

      {/* Toast */}
      {msg.text && (
        <div style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 9, fontSize: 13, fontWeight: 500, background: msg.type === "error" ? "#FEE2E2" : "#ECFDF5", color: msg.type === "error" ? "#B91C1C" : "#047857", border: `1px solid ${msg.type === "error" ? "#FCA5A5" : "#A7F3D0"}` }}>{msg.text}</div>
      )}

      {/* Default form card */}
      <div style={{ border: "1px dashed #D7DEE6", borderRadius: 12, padding: 16, marginBottom: 14, background: "#FAFBFC", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "#0F172A" }}>Default booking form <span style={{ fontSize: 11, fontWeight: 500, color: "#9CA3AF" }}>· always on</span></p>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "#6B7280" }}>Shows your full catalog. This is your main booking link.</p>
        </div>
        <code style={{ fontSize: 12, color: "#475569", background: "#fff", border: "1px solid #E9ECF0", borderRadius: 7, padding: "5px 9px" }}>/{tenant?.slug || "…"}/book</code>
      </div>

      {/* Client-portal booking form selector */}
      {isOwnerOrAdmin && (
        <div style={{ border: "1px solid #E9ECF0", borderRadius: 12, padding: 16, marginBottom: 14, background: "#fff", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "#0F172A" }}>Client portal “Book New Shoot” form</p>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "#6B7280", maxWidth: 520 }}>
              Choose which form your agents/clients get when they tap <strong>Book New Shoot</strong> inside their portal. Pick your niche’s form (e.g. Real Estate) so the right fields — like square footage — are collected.
            </p>
          </div>
          <select
            value={tenant?.portalBookingFormSlug || ""}
            onChange={(e) => savePortalForm(e.target.value)}
            style={{ ...inputStyle, width: 240, flexShrink: 0 }}
            onFocus={focusIn} onBlur={focusOut}
          >
            <option value="">Default catalog (/book)</option>
            {forms.filter((f) => f.active).map((f) => (
              <option key={f.id} value={f.slug}>{f.name}</option>
            ))}
          </select>
        </div>
      )}

      {/* Forms list */}
      {forms.length === 0 ? (
        <div style={{ border: "1px solid #E9ECF0", borderRadius: 12, padding: "40px 20px", textAlign: "center" }}>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "#0F172A" }}>No custom forms yet</p>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "#6B7280" }}>Create a form to offer a tailored booking flow — e.g. a real-estate form or a retainer form.</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {forms.map(form => (
            <div key={form.id} style={{ border: "1px solid #E9ECF0", borderRadius: 12, padding: 16, opacity: form.active ? 1 : 0.62 }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#0F172A" }}>{form.name}</h3>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", padding: "2px 8px", borderRadius: 99, background: form.active ? "#ECFDF5" : "#F3F4F6", color: form.active ? "#047857" : "#9CA3AF" }}>{form.active ? "Active" : "Inactive"}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    <code style={{ fontSize: 12, color: "#475569", background: "#F7F9FB", border: "1px solid #E9ECF0", borderRadius: 7, padding: "5px 9px" }}>/{tenant?.slug || "…"}/book/f/{form.slug}</code>
                    <button onClick={() => copyLink(form)} style={{ height: 28, padding: "0 10px", border: "1px solid #E9ECF0", background: "#fff", color: copiedId === form.id ? "#047857" : "#475569", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>{copiedId === form.id ? "Copied!" : "Copy link"}</button>
                    <a href={formUrl(form)} target="_blank" rel="noreferrer" style={{ height: 28, padding: "0 10px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Open ↗</a>
                  </div>
                  <div style={{ display: "flex", gap: 10, marginTop: 10, flexWrap: "wrap", fontSize: 11.5, color: "#6B7280" }}>
                    <span>{form.categoryKeys?.length ? `${form.categoryKeys.length} categor${form.categoryKeys.length === 1 ? "y" : "ies"}` : "Full catalog"}</span>
                    <span>·</span>
                    <span>{form.customFields?.length || 0} custom field{(form.customFields?.length || 0) === 1 ? "" : "s"}</span>
                    <span>·</span>
                    <span>{form.payment?.mode === "none" ? "No payment" : form.payment?.mode === "full" ? "Pay in full" : form.payment?.mode === "deposit" ? `${form.payment?.depositPercent ?? 50}% deposit` : "Account default"}</span>
                  </div>
                </div>
                {isOwnerOrAdmin && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <Toggle on={form.active} onChange={() => toggleActive(form)} />
                    <button onClick={() => setEditing(form)} style={{ height: 32, padding: "0 12px", border: "1px solid #E9ECF0", background: "#fff", color: "#475569", borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>Edit</button>
                    <button onClick={() => deleteForm(form)} style={{ height: 32, padding: "0 10px", border: "1px solid #E9ECF0", background: "#fff", color: "#DC2626", borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>Delete</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing !== undefined && (
        <FormModal form={editing} categories={categories} onSave={saveForm} onClose={() => setEditing(undefined)} />
      )}
      {catsOpen && (
        <CategoriesModal categories={categories} onSave={saveCategories} onClose={() => setCatsOpen(false)} />
      )}
    </div>
  );
}
