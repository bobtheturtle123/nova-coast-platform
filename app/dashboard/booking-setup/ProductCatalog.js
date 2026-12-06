"use client";

import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { auth } from "@/lib/firebase";
import { useToast } from "@/components/Toast";
import { isDemo, getDemoProducts } from "@/lib/demoData";
import AryeoImport from "@/components/dashboard/AryeoImport";
import { getActiveTiers, depositLabel, getMeasurementUnitLabel } from "@/lib/catalogUtils";
import { stripMarkdown } from "@/components/RichText";
import RichTextEditor from "@/components/RichTextEditor";

async function uploadProductMedia(file) {
  const token = await auth.currentUser.getIdToken();
  const res = await fetch("/api/dashboard/products/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ fileName: file.name, fileType: file.type }),
  });
  const { uploadUrl, publicUrl, error } = await res.json();
  if (error) throw new Error(error);
  await fetch(uploadUrl, { method: "PUT", body: file });
  return publicUrl;
}

const SQFT_TIERS = ["Tiny", "Small", "Medium", "Large", "XL", "XXL"];
const TIER_LABELS = {
  Tiny:   "0–800 sqft",
  Small:  "801–2,500",
  Medium: "2,501–4,000",
  Large:  "4,001–6,000",
  XL:     "6,001–8,500",
  XXL:    "8,500+",
};

const TYPE_META = {
  packages:  { label: "Packages",   singular: "Package",   color: "bg-blue-50 text-blue-700 border-blue-200" },
  services:  { label: "Services",   singular: "Service",   color: "bg-purple-50 text-purple-700 border-purple-200" },
  addons:    { label: "Add-ons",    singular: "Add-on",    color: "bg-amber-50 text-amber-700 border-amber-200" },
  retainers: { label: "Retainers",  singular: "Retainer",  color: "bg-teal-50 text-teal-700 border-teal-200" },
};

const BILLING_INTERVALS = [
  { value: "month",   label: "Monthly",   stripe: { interval: "month",  interval_count: 1 } },
  { value: "quarter", label: "Quarterly", stripe: { interval: "month",  interval_count: 3 } },
  { value: "year",    label: "Annually",  stripe: { interval: "year",   interval_count: 1 } },
];

function intervalLabel(v) {
  return BILLING_INTERVALS.find((b) => b.value === v)?.label || "Monthly";
}

// ─── Product edit form ────────────────────────────────────────────────────────
function ProductForm({ item, type: initialType, allServices, allPackages, allAddons, teamMembers, pricingConfig, tenant, categories = [], onSave, onDelete, onClose }) {
  const [type, setType] = useState(initialType);
  const [form, setForm] = useState(() => ({
    name:         item?.name         || "",
    description:  item?.description  || "",
    mediaUrls:    item?.mediaUrls    || (item?.thumbnailUrl ? [item.thumbnailUrl] : []),
    price:        item?.price        || 0,
    tagline:      item?.tagline      || "",
    deliverables: item?.deliverables || "",
    active:       item?.active !== false,
    featured:     item?.featured     || false,
    tiered:       !!(item?.priceTiers) && !(item?.quantityOptions?.length),
    priceTiers:   item?.priceTiers || {},
    // Quantity fixed-price options mode (mutually exclusive with tiered/flat).
    quantityMode:    !!(item?.quantityOptions?.length),
    quantityOptions: item?.quantityOptions?.length
      ? item.quantityOptions.map((o) => ({ label: o.label || "", price: o.price ?? "" }))
      : [{ label: "", price: "" }],
    includes:     item?.includes     || [],
    showWith:     item?.showWith     || [],
    isTwilight:   item?.isTwilight   || false,
    assignedPhotographers: item?.assignedPhotographers || [],
    payRate:       item?.payRate       ?? "",
    payRateTiers:  item?.payRateTiers  || {},
    duration:      item?.duration      ?? "",
    durationTiers: item?.durationTiers || {},
    billingInterval: item?.billingInterval || "month",
    categories:    Array.isArray(item?.categories) ? item.categories : [],
  }));
  const [saving,      setSaving]      = useState(false);
  const [deleting,    setDeleting]    = useState(false);
  const [uploading,   setUploading]   = useState(false);
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef(null);

  function field(key) {
    return (e) => setForm((f) => ({ ...f, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  }

  function tierField(tier) {
    return (e) => setForm((f) => ({
      ...f,
      priceTiers: { ...f.priceTiers, [tier]: Number(e.target.value) || 0 },
    }));
  }

  // Pricing mode is a three-way choice (non-retainers): flat / by-size tiers /
  // by-quantity options. tiered + quantityMode are mutually exclusive.
  function setPriceMode(mode) {
    setForm((f) => ({ ...f, tiered: mode === "tiers", quantityMode: mode === "quantity" }));
  }

  function setOption(i, key) {
    return (e) => setForm((f) => ({
      ...f,
      quantityOptions: f.quantityOptions.map((o, n) => (n === i ? { ...o, [key]: e.target.value } : o)),
    }));
  }
  function addOption() {
    setForm((f) => ({ ...f, quantityOptions: [...f.quantityOptions, { label: "", price: "" }] }));
  }
  function removeOption(i) {
    setForm((f) => ({
      ...f,
      quantityOptions: f.quantityOptions.length <= 1 ? f.quantityOptions : f.quantityOptions.filter((_, n) => n !== i),
    }));
  }

  function toggleCategory(key) {
    setForm((f) => ({
      ...f,
      categories: f.categories.includes(key)
        ? f.categories.filter((k) => k !== key)
        : [...f.categories, key],
    }));
  }

  function toggleService(svcId) {
    setForm((f) => ({
      ...f,
      includes: f.includes.includes(svcId)
        ? f.includes.filter((id) => id !== svcId)
        : [...f.includes, svcId],
    }));
  }

  function toggleShowWith(id) {
    setForm((f) => ({
      ...f,
      showWith: f.showWith.includes(id)
        ? f.showWith.filter((x) => x !== id)
        : [...f.showWith, id],
    }));
  }

  function togglePhotographer(uid) {
    setForm((f) => ({
      ...f,
      assignedPhotographers: f.assignedPhotographers.includes(uid)
        ? f.assignedPhotographers.filter((id) => id !== uid)
        : [...f.assignedPhotographers, uid],
    }));
  }

  async function handleMediaUpload(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const urls = await Promise.all(files.map((f) => uploadProductMedia(f)));
      setForm((f) => ({ ...f, mediaUrls: [...f.mediaUrls, ...urls] }));
    } catch (err) {
      setUploadError("Upload failed: " + err.message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function removeMedia(idx) {
    setForm((f) => ({ ...f, mediaUrls: f.mediaUrls.filter((_, i) => i !== idx) }));
  }

  function moveMedia(from, to) {
    setForm((f) => {
      const arr = [...f.mediaUrls];
      const [item] = arr.splice(from, 1);
      arr.splice(to, 0, item);
      return { ...f, mediaUrls: arr };
    });
  }

  function setCover(idx) {
    if (idx === 0) return;
    moveMedia(idx, 0);
  }

  // Keep only tier keys that match the studio's currently-configured tiers, so
  // stale/orphan keys (often from imports) can't linger and skew "From $X".
  function pruneTiers(obj) {
    const names = (pricingConfig?.tiers || []).map((t) => t.name);
    if (names.length === 0) return obj || null;
    const valid = new Set(names);
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (valid.has(k)) out[k] = Number(v) || 0;
    }
    return out;
  }

  async function handleSave() {
    setSaving(true);
    const payload = {
      name:        form.name,
      description: form.description,
      mediaUrls:   form.mediaUrls,
      thumbnailUrl: form.mediaUrls[0] || "",
      price:       Number(form.price),
      active:      form.active,
      assignedPhotographers: type === "retainers" ? [] : form.assignedPhotographers,
      categories: Array.isArray(form.categories) ? form.categories : [],
      ...(type === "retainers" ? {
        billingInterval: form.billingInterval || "month",
        recurring:       true,
        priceTiers:      null,
        quantityOptions: null,
      } : form.quantityMode ? {
        // Quantity fixed-price options — the sole pricing source. Drop blank rows;
        // sqft tiers are cleared since they're mutually exclusive.
        quantityOptions: form.quantityOptions
          .map((o) => ({ label: String(o.label || "").trim(), price: Number(o.price) || 0 }))
          .filter((o) => o.label || o.price > 0),
        priceTiers: null,
        // Keep flat price synced to the first option for "From $" displays.
        price: Number(form.quantityOptions.find((o) => o.label || Number(o.price) > 0)?.price) || 0,
      } : {
        // Prune to ONLY the currently-configured tiers — drops stale/orphan tier
        // keys left over from imports (e.g. a hidden "$549" under a tier name that
        // no longer exists), which is what made "From $549" stick after editing.
        ...(form.tiered ? { priceTiers: pruneTiers(form.priceTiers) } : { priceTiers: null }),
        quantityOptions: null,
      }),
      ...(type === "packages" ? { featured: form.featured, includes: form.includes } : {}),
      ...(type === "addons" ? { showWith: form.showWith } : {}),
      ...((type === "services" || type === "packages") ? { isTwilight: form.isTwilight } : {}),
      ...((type === "services" || type === "packages") ? {
        duration:      !form.tiered && form.duration !== "" ? Number(form.duration) : null,
        durationTiers: form.tiered && Object.keys(form.durationTiers).length > 0 ? pruneTiers(form.durationTiers) : null,
      } : {}),
      ...(type !== "retainers" ? {
        payRate:      form.payRate !== "" ? Number(form.payRate) : null,
        payRateTiers: form.tiered && Object.keys(form.payRateTiers).length > 0 ? pruneTiers(form.payRateTiers) : null,
      } : {}),
    };
    await onSave(payload, type);
    setSaving(false);
  }

  async function handleDelete() {
    if (!window.confirm("Delete this product? This cannot be undone.")) return;
    setDeleting(true);
    await onDelete();
    setDeleting(false);
  }

  return (
    <div className="modal-backdrop">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="modal-card relative w-full max-w-3xl max-h-[92vh] overflow-y-auto">
        <div className="px-8 py-5 flex items-center justify-between sticky top-0 bg-white z-10" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <h2 className="font-semibold text-[#0F172A] text-base">
            {item ? `Edit ${TYPE_META[type].singular}` : "New Item"}
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
        </div>

        <div className="px-8 py-7 space-y-7">
          {(() => {
            // All form state + handlers stay here in ProductForm (one save path);
            // each purpose-built editor just arranges the shared pieces for its type.
            const ctx = {
              item, type, form, setForm, field, pricingConfig, tenant, categories,
              allServices, allPackages, allAddons, teamMembers,
              fileInputRef, uploading, uploadError, handleMediaUpload, removeMedia, moveMedia, setCover,
              setPriceMode, setOption, addOption, removeOption,
              toggleCategory, toggleService, toggleShowWith, togglePhotographer,
            };
            return (
              <>
                {!item && <TypePicker type={type} setType={setType} />}
                <ProductPreview form={form} type={type} />
                {type === "packages"  && <PackageEditor  ctx={ctx} />}
                {type === "services"  && <ServiceEditor  ctx={ctx} />}
                {type === "addons"    && <AddonEditor    ctx={ctx} />}
                {type === "retainers" && <RetainerEditor ctx={ctx} />}
              </>
            );
          })()}
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between sticky bottom-0 bg-white">
          {item ? (
            <button onClick={handleDelete} disabled={deleting}
              className="text-sm text-red-500 hover:text-red-700 disabled:opacity-50">
              {deleting ? "Deleting…" : "Delete product"}
            </button>
          ) : <div />}
          <div className="flex gap-3">
            <button onClick={onClose} className="btn-outline px-4 py-2 text-sm">Cancel</button>
            <button onClick={handleSave} disabled={saving || !form.name.trim()}
              className="btn-primary px-6 py-2 text-sm">
              {saving ? "Saving…" : "Save →"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function fmtMoney(v) {
  const n = Number(v);
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: n % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(n);
}

// ─── Shared editor building blocks ──────────────────────────────────────────
// Every product editor (Package / Service / Add-on / Retainer) is composed from
// these pieces + a type-specific selection below, instead of one do-everything
// modal. Each takes the shared `ctx` (form state + handlers) from ProductForm so
// save/validation logic stays in one place and behavior is identical per type.

/**
 * A read-only view of a setting this product INHERITS from the studio's Settings,
 * with a contextual shortcut to edit it at its source. Never duplicates a writer
 * and never hardcodes the value — it shows the actual effective config.
 */
function InheritedSetting({ label, value, section, linkText = "Edit in Settings", note }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5">
      <svg className="w-4 h-4 text-gray-400 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
      </svg>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">{label}</span>
          <a href={`/dashboard/settings?section=${section}`}
            className="text-xs font-semibold text-[#3486cf] hover:underline whitespace-nowrap">{linkText} →</a>
        </div>
        <p className="text-sm text-[#0F172A] mt-0.5">{value}</p>
        {note && <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">{note}</p>}
      </div>
    </div>
  );
}

function TypePicker({ type, setType }) {
  return (
    <div>
      <label className="label-field">Item Type</label>
      <div className="flex gap-2">
        {Object.entries(TYPE_META).map(([t, meta]) => (
          <button key={t} type="button" onClick={() => setType(t)}
            className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${
              type === t
                ? "border-[#3486cf] bg-[#3486cf] text-white shadow-sm"
                : "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
            }`}>
            {meta.singular}
          </button>
        ))}
      </div>
    </div>
  );
}

function ProductPreview({ form, type }) {
  return (
    <div className="flex gap-4 p-4 bg-gray-50 rounded-lg border border-gray-200">
      <div className="w-20 h-20 rounded-lg bg-gray-200 overflow-hidden flex-shrink-0">
        {form.mediaUrls[0]
          ? <img src={form.mediaUrls[0]} alt="" className="w-full h-full object-cover" />
          : <div className="w-full h-full flex items-center justify-center text-2xl opacity-30">🏠</div>
        }
      </div>
      <div className="min-w-0">
        <p className="font-semibold text-[#0F172A] truncate">{form.name || "Product Name"}</p>
        {form.tagline && <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{form.tagline}</p>}
        {!form.tagline && form.description && (
          <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{form.description}</p>
        )}
        <p className="text-sm font-semibold text-[#0F172A] mt-1">
          {type === "retainers"
            ? `${fmtMoney(Number(form.price))} / ${{ month: "month", quarter: "quarter", year: "year" }[form.billingInterval] || "month"}`
            : form.quantityMode
              ? (() => { const pv = form.quantityOptions.map((o) => Number(o.price)).filter((v) => v > 0); return pv.length > 0 ? `From ${fmtMoney(Math.min(...pv))}` : "Set option prices below"; })()
              : form.tiered
                ? (() => { const tv = Object.values(form.priceTiers).filter(v => v > 0); return tv.length > 0 ? `From ${fmtMoney(Math.min(...tv))}` : "Set tier prices below"; })()
                : fmtMoney(Number(form.price))}
        </p>
      </div>
    </div>
  );
}

function CoreFields({ ctx }) {
  const { form, field, setForm } = ctx;
  return (
    <>
      <div>
        <label className="label-field">Title</label>
        <input type="text" value={form.name} onChange={field("name")} className="input-field w-full" placeholder="Product name" />
      </div>
      <div>
        <label className="label-field">Description</label>
        <RichTextEditor
          value={form.description}
          onChange={(md) => setForm((f) => ({ ...f, description: md }))}
          placeholder="Describe what this includes…"
        />
        <p className="text-xs text-gray-400 mt-1">Formatting here is exactly how clients will see it. Ctrl+Z undoes changes.</p>
      </div>
    </>
  );
}

function CategoriesField({ ctx }) {
  const { categories, form, toggleCategory } = ctx;
  if (!categories.length) return null;
  return (
    <div>
      <label className="label-field">Form Categories</label>
      <p className="text-xs text-gray-400 mb-2">Tag this product so category-filtered booking forms can include it. Untagged products appear in every form.</p>
      <div className="flex flex-wrap gap-2">
        {categories.map((c) => {
          const on = form.categories.includes(c.key);
          return (
            <button key={c.key} type="button" onClick={() => toggleCategory(c.key)}
              className={`h-8 px-3 rounded-full border text-[12.5px] font-semibold transition-colors ${
                on ? "border-[#3486cf] bg-[#3486cf] text-white" : "border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50"
              }`}>
              {c.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RetainerBilling({ ctx }) {
  const { form, setForm } = ctx;
  return (
    <div>
      <label className="label-field">Billing Interval</label>
      <div className="flex gap-2">
        {BILLING_INTERVALS.map((b) => (
          <button key={b.value} type="button" onClick={() => setForm((f) => ({ ...f, billingInterval: b.value }))}
            className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${
              form.billingInterval === b.value
                ? "border-[#3486cf] bg-[#3486cf] text-white"
                : "border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50"
            }`}>
            {b.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-400 mt-1.5">Clients will be charged on this schedule. A Stripe Price is created automatically. Editing this plan later never changes clients already subscribed — it only updates the price new subscribers pay.</p>
    </div>
  );
}

function MediaField({ ctx }) {
  const { form, fileInputRef, uploading, uploadError, handleMediaUpload, removeMedia, moveMedia, setCover } = ctx;
  return (
    <details className="border border-gray-200 rounded-lg" open={form.mediaUrls.length > 0}>
      <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-gray-50 rounded-lg">
        <span className="text-sm font-medium text-[#0F172A]">
          Photos / Videos
          {form.mediaUrls.length > 0 && <span className="ml-2 text-xs text-gray-400">{form.mediaUrls.length} added</span>}
        </span>
        <span className="text-xs text-gray-400">optional</span>
      </summary>
      <div className="px-4 pb-4 pt-2 border-t border-gray-100">
      <input ref={fileInputRef} type="file" multiple
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
        className="hidden" onChange={handleMediaUpload} />
      {form.mediaUrls.length > 0 && (
        <div className="flex gap-2 flex-wrap mb-3">
          {form.mediaUrls.map((url, idx) => (
            <div key={url + idx} className="relative w-20 h-20 rounded-lg overflow-hidden border-2 group"
              style={{ borderColor: idx === 0 ? "#3486cf" : "#e5e7eb" }}>
              {url.match(/\.(mp4|mov|webm)$/i)
                ? <video src={url} className="w-full h-full object-cover" />
                : <img src={url} alt="" className="w-full h-full object-cover" />
              }
              {idx === 0 && (
                <div className="absolute bottom-0 left-0 right-0 bg-[#3486cf]/70 text-white text-[9px] text-center py-0.5 font-semibold tracking-wide">
                  COVER
                </div>
              )}
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1">
                <div className="flex gap-1">
                  <button type="button" onClick={() => moveMedia(idx, idx - 1)} disabled={idx === 0}
                    className="w-5 h-5 bg-white/20 hover:bg-white/40 text-white rounded text-xs disabled:opacity-30 flex items-center justify-center">
                    ←
                  </button>
                  <button type="button" onClick={() => moveMedia(idx, idx + 1)} disabled={idx === form.mediaUrls.length - 1}
                    className="w-5 h-5 bg-white/20 hover:bg-white/40 text-white rounded text-xs disabled:opacity-30 flex items-center justify-center">
                    →
                  </button>
                </div>
                {idx !== 0 && (
                  <button type="button" onClick={() => setCover(idx)}
                    className="text-[9px] text-white/90 bg-[#3486cf]/60 hover:bg-[#3486cf] px-1.5 py-0.5 rounded font-semibold tracking-wide">
                    Set Cover
                  </button>
                )}
                <button type="button" onClick={() => removeMedia(idx)}
                  className="text-[9px] text-white/80 hover:text-red-300">
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading}
        className="btn-outline text-sm px-4 py-2 flex items-center gap-2">
        {uploading
          ? <><div className="w-3 h-3 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" /> Uploading…</>
          : <><svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg> Upload Photos or Video</>
        }
      </button>
      <p className="text-xs text-gray-400 mt-1">First image is the cover. Images and videos only.</p>
      {uploadError && <p className="text-xs text-red-500 mt-1">{uploadError}</p>}
      </div>
    </details>
  );
}

function IncludedServicesSection({ ctx }) {
  const { form, field, allServices, allAddons, toggleService } = ctx;
  return (
    <>
      <details className="border border-gray-200 rounded-lg">
        <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-gray-50 rounded-lg">
          <span className="text-sm font-medium text-[#0F172A]">
            Included services
            {form.includes.length > 0 && (
              <span className="ml-2 text-xs text-gray-400">{form.includes.length} selected</span>
            )}
          </span>
          <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
        </summary>
        <div className="px-4 pb-4 pt-1">
          <p className="text-xs text-gray-500 mb-2">
            Optional. Tick the individual services this package bundles together (e.g. Photography + Drone + Twilight).
            This is just for your reference and to show clients what&apos;s included — it doesn&apos;t change the package price.
          </p>
          <div className="border border-gray-200 rounded-xl divide-y divide-gray-100 overflow-hidden">
            {allServices.length > 0 && (
              <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide px-4 pt-2.5 pb-1 bg-gray-50">Services</p>
            )}
            {allServices.map((svc) => (
              <label key={svc.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 cursor-pointer">
                <input type="checkbox" checked={form.includes.includes(svc.id)}
                  onChange={() => toggleService(svc.id)} className="rounded" />
                <span className="text-sm text-[#0F172A]">{svc.name}</span>
              </label>
            ))}
            {allAddons?.length > 0 && (
              <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide px-4 pt-2.5 pb-1 bg-gray-50">Add-ons</p>
            )}
            {(allAddons || []).map((ad) => (
              <label key={ad.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 cursor-pointer">
                <input type="checkbox" checked={form.includes.includes(ad.id)}
                  onChange={() => toggleService(ad.id)} className="rounded" />
                <span className="text-sm text-[#0F172A]">{ad.name}</span>
              </label>
            ))}
            {allServices.length === 0 && (allAddons?.length || 0) === 0 && (
              <p className="text-xs text-gray-400 px-4 py-3">No services or add-ons yet — add them first to include them.</p>
            )}
          </div>
        </div>
      </details>
      <div className="flex items-center gap-3">
        <input type="checkbox" id="featured" checked={form.featured} onChange={field("featured")} className="rounded" />
        <label htmlFor="featured" className="text-sm font-medium text-[#0F172A] cursor-pointer">
          Mark as featured / Most Popular
        </label>
      </div>
    </>
  );
}

function ShowWithSection({ ctx }) {
  const { form, allServices, allPackages, toggleShowWith } = ctx;
  if (!(allServices.length > 0 || allPackages?.length > 0)) return null;
  return (
    <div>
      <label className="label-field">Show only when these are selected</label>
      <p className="text-xs text-gray-400 mb-2">Leave blank to always show this add-on.</p>
      <div className="border border-gray-200 rounded-xl divide-y divide-gray-100">
        {allPackages?.length > 0 && (
          <div className="px-4 py-2 bg-gray-50">
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Packages</p>
            <div className="space-y-1">
              {allPackages.map((pkg) => (
                <label key={pkg.id} className="flex items-center gap-2.5 cursor-pointer py-0.5">
                  <input type="checkbox" checked={form.showWith.includes(pkg.id)}
                    onChange={() => toggleShowWith(pkg.id)} className="rounded" />
                  <span className="text-sm text-[#0F172A]">{pkg.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {allServices.length > 0 && (
          <div className="px-4 py-2">
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Services</p>
            <div className="space-y-1">
              {allServices.map((svc) => (
                <label key={svc.id} className="flex items-center gap-2.5 cursor-pointer py-0.5">
                  <input type="checkbox" checked={form.showWith.includes(svc.id)}
                    onChange={() => toggleShowWith(svc.id)} className="rounded" />
                  <span className="text-sm text-[#0F172A]">{svc.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Pricing editor. `modes` controls which pricing models this product type offers:
 *   - retainers → flat only, billed per interval (retainer=true)
 *   - add-ons   → ["flat","quantity"] (compact; no size table for a fixed-price add-on)
 *   - services/packages → ["flat","tiers","quantity"]
 * Only renders a size/tier table when the "By size" mode is actually selected,
 * using the studio's real configured tiers (names/ranges). `showDeposit` surfaces
 * the inherited deposit rule read-only with a shortcut to Settings → Booking.
 */
function PricingSection({ ctx, modes, retainer = false, showDeposit = false }) {
  const { type, form, field, setForm, pricingConfig, tenant, setPriceMode, setOption, addOption, removeOption } = ctx;
  const mode = form.quantityMode ? "quantity" : form.tiered ? "tiers" : "flat";
  const MODE_META = {
    flat:     ["Flat price",  "One set price"],
    tiers:    ["By size",     "Price per sq ft tier"],
    quantity: ["By quantity", "Fixed-price options"],
  };
  const unitLabel = getMeasurementUnitLabel(pricingConfig);
  const activeTierCount = getActiveTiers(pricingConfig).length;

  return (
    <details className="border border-gray-200 rounded-lg" open>
      <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-gray-50 rounded-lg">
        <span className="text-sm font-medium text-[#0F172A]">
          Pricing{retainer ? ` — billed ${intervalLabel(form.billingInterval).toLowerCase()}` : ""}
        </span>
      </summary>
      <div className="px-4 pb-5 pt-4 border-t border-gray-100 space-y-4">
        {/* Mode picker — only when more than one mode is offered */}
        {!retainer && modes.length > 1 && (
          <div className={`grid gap-2`} style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
            {modes.map((m) => (
              <button key={m} type="button" onClick={() => setPriceMode(m)}
                className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                  mode === m ? "border-[#3486cf] bg-[#3486cf]/5 ring-1 ring-[#3486cf]/20" : "border-gray-200 hover:border-gray-300"
                }`}>
                <span className={`block text-sm font-semibold ${mode === m ? "text-[#3486cf]" : "text-[#0F172A]"}`}>{MODE_META[m][0]}</span>
                <span className="block text-[11px] text-gray-400 mt-0.5 leading-tight">{MODE_META[m][1]}</span>
              </button>
            ))}
          </div>
        )}

        {/* FLAT (also all retainers) */}
        {(retainer || (!form.tiered && !form.quantityMode)) && (
          <div className="flex items-center gap-2 pt-1">
            <span className="text-gray-400">$</span>
            <input type="number" value={form.price} onChange={field("price")} min="0" step="0.01"
              className="input-field w-40" />
            {retainer && <span className="text-xs text-gray-400">per {intervalLabel(form.billingInterval).toLowerCase().replace("ly", "")}</span>}
          </div>
        )}

        {/* BY SIZE — per-tier prices (only when the mode is both offered and selected) */}
        {!retainer && modes.includes("tiers") && form.tiered && (() => {
          const tiers = getActiveTiers(pricingConfig);
          if (tiers.length === 0) {
            return <p className="text-xs text-amber-600">Configure pricing tiers in Settings → Pricing first.</p>;
          }
          return (
            <div className="space-y-3">
              <InheritedSetting
                label="Size tiers"
                section="pricing"
                value={`${tiers.length} ${unitLabel} tier${tiers.length === 1 ? "" : "s"} — prices below are per tier`}
                note="Tier names and size ranges come from your studio Pricing settings."
              />
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Price per tier</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {tiers.map((tier) => (
                  <div key={tier.name}>
                    <label className="block text-xs text-gray-500 mb-1">
                      {tier.label || tier.name}
                      <span className="text-gray-400 ml-1">
                        ({(!tier.max || tier.max >= 999999) ? "unlimited" : `to ${Number(tier.max).toLocaleString()}`})
                      </span>
                    </label>
                    <div className="flex items-center gap-1">
                      <span className="text-gray-400 text-sm">$</span>
                      <input type="number" value={form.priceTiers[tier.name] || ""}
                        onChange={(e) => setForm((f) => ({ ...f, priceTiers: { ...f.priceTiers, [tier.name]: Number(e.target.value) || 0 } }))}
                        min="0" step="0.01" className="input-field py-1.5 text-sm w-full" placeholder="0" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {/* BY QUANTITY — discrete fixed-price options */}
        {!retainer && modes.includes("quantity") && form.quantityMode && (
          <div className="space-y-3">
            <p className="text-xs text-gray-500 leading-relaxed">
              Offer set quantity choices, each with its own total price. Customers pick one on the booking page
              (e.g. <span className="font-medium text-gray-600">1 Photo — $40</span>, <span className="font-medium text-gray-600">3 Photos — $100</span>).
            </p>
            <div className="space-y-2">
              {form.quantityOptions.map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="text" value={opt.label} onChange={setOption(i, "label")}
                    placeholder="Option label — e.g. 3 Photos"
                    className="input-field flex-1 text-sm" />
                  <div className="flex items-center gap-1">
                    <span className="text-gray-400 text-sm">$</span>
                    <input type="number" value={opt.price} onChange={setOption(i, "price")} min="0" step="0.01"
                      placeholder="0" className="input-field py-1.5 text-sm w-24" />
                  </div>
                  <button type="button" onClick={() => removeOption(i)} disabled={form.quantityOptions.length <= 1}
                    title="Remove option"
                    className="text-gray-300 hover:text-red-500 disabled:opacity-30 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-50 text-lg leading-none">
                    ×
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={addOption}
              className="text-sm font-medium text-[#3486cf] hover:text-[#2a6ba8] flex items-center gap-1">
              <span className="text-base leading-none">+</span> Add option
            </button>
            <p className="text-[11px] text-gray-400">The lowest-priced option shows as the “From” price on your list and booking cards.</p>
          </div>
        )}

        {/* Inherited deposit rule (read-only) — one-time bookings only */}
        {showDeposit && (
          <InheritedSetting
            label="Deposit at checkout"
            section="booking"
            value={depositLabel(tenant?.bookingConfig?.deposit)}
            note="Applied to this product when a customer books. Booking forms can override this per form."
          />
        )}
      </div>
    </details>
  );
}

function PayRateSection({ ctx }) {
  const { type, form, setForm, pricingConfig } = ctx;
  return (
    <details className="border border-gray-200 rounded-lg">
      <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-gray-50 rounded-lg">
        <span className="text-sm font-medium text-[#0F172A]">Photographer Pay Rate</span>
        <span className="text-xs text-gray-400">optional</span>
      </summary>
      <div className="px-4 pb-4 pt-2 border-t border-gray-100 space-y-3">
        <p className="text-xs text-gray-500">
          Flat pay per booking for this {TYPE_META[type].singular.toLowerCase()}. Leave blank to use your team-rate defaults.
        </p>
        {!form.tiered ? (
          <div className="flex items-center gap-2">
            <span className="text-gray-400">$</span>
            <input type="number" value={form.payRate} min="0" step="0.01" placeholder="e.g. 80"
              onChange={(e) => setForm((f) => ({ ...f, payRate: e.target.value }))}
              className="input-field w-40" />
            <span className="text-xs text-gray-400">per booking</span>
          </div>
        ) : (
          (() => {
            const tiers = getActiveTiers(pricingConfig);
            if (tiers.length === 0) return null;
            return (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {tiers.map((tier) => (
                  <div key={tier.name}>
                    <label className="block text-xs text-gray-500 mb-1">{tier.label || tier.name}</label>
                    <div className="flex items-center gap-1">
                      <span className="text-gray-400 text-sm">$</span>
                      <input type="number" value={form.payRateTiers[tier.name] || ""}
                        onChange={(e) => setForm((f) => ({ ...f, payRateTiers: { ...f.payRateTiers, [tier.name]: Number(e.target.value) || 0 } }))}
                        min="0" step="0.01" className="input-field py-1.5 text-sm w-full" placeholder="0" />
                    </div>
                  </div>
                ))}
              </div>
            );
          })()
        )}
        <InheritedSetting
          label="Default team rates"
          section="teamrates"
          value="Set per photographer when no per-product rate is entered"
          note="Leave the field above blank to fall back to each photographer's configured rate."
        />
      </div>
    </details>
  );
}

function PhotographerSection({ ctx }) {
  const { form, teamMembers, togglePhotographer } = ctx;
  if (!(teamMembers?.length > 0)) return null;
  return (
    <details className="border border-gray-200 rounded-lg">
      <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-gray-50 rounded-lg">
        <span className="text-sm font-medium text-[#0F172A]">
          Assigned Photographers
          {form.assignedPhotographers.length > 0 && <span className="ml-2 text-xs text-gray-400">{form.assignedPhotographers.length} selected</span>}
        </span>
        <span className="text-xs text-gray-400">optional</span>
      </summary>
      <div className="px-4 pb-4 pt-2 border-t border-gray-100">
      <p className="text-xs text-gray-400 mb-2">Only these photographers will be assigned to this service. Leave blank for all.</p>
      <div className="border border-gray-200 rounded-xl divide-y divide-gray-100 overflow-hidden">
        {teamMembers.map((m) => (
          <label key={m.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 cursor-pointer">
            <input
              type="checkbox"
              checked={form.assignedPhotographers.includes(m.id)}
              onChange={() => togglePhotographer(m.id)}
              className="rounded border-gray-300 text-[#3486cf]"
            />
            <div className="w-6 h-6 rounded-full flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0"
              style={{ background: m.color || "#6B7280" }}>
              {m.name?.[0]?.toUpperCase()}
            </div>
            <span className="text-sm text-[#0F172A]">{m.name}</span>
          </label>
        ))}
      </div>
      </div>
    </details>
  );
}

function DurationSection({ ctx }) {
  const { type, form, field, setForm, pricingConfig } = ctx;
  return (
    <details className="border border-gray-200 rounded-lg">
      <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-gray-50 rounded-lg">
        <div>
          <span className="text-sm font-medium text-[#0F172A]">Appointment Duration</span>
          {!form.tiered && form.duration ? (
            <span className="ml-2 text-xs text-gray-400">
              {Math.floor(Number(form.duration) / 60) > 0 ? `${Math.floor(Number(form.duration) / 60)}h ` : ""}{Number(form.duration) % 60 > 0 ? `${Number(form.duration) % 60}m` : ""}
            </span>
          ) : null}
        </div>
        <span className="text-xs text-gray-400">optional</span>
      </summary>
      <div className="px-4 pb-4 pt-2 border-t border-gray-100">
        <p className="text-xs text-gray-500 mb-3">
          How long this {TYPE_META[type].singular.toLowerCase()} takes. Used to calculate appointment end times and suggest duration when booking.
          {form.tiered ? " Set per property size since pricing is tiered." : ""}
        </p>
        {!form.tiered ? (
          <div className="flex items-center gap-2">
            <input type="number" value={form.duration} min="0" max="480" step="15"
              onChange={field("duration")}
              className="input-field w-28" placeholder="e.g. 90" />
            <span className="text-xs text-gray-400">min</span>
            {form.duration && (
              <span className="text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded">
                ≈ {Math.floor(Number(form.duration) / 60) > 0 ? `${Math.floor(Number(form.duration) / 60)}h ` : ""}{Number(form.duration) % 60 > 0 ? `${Number(form.duration) % 60}m` : ""}
              </span>
            )}
          </div>
        ) : (
          (() => {
            const tiers = getActiveTiers(pricingConfig);
            if (tiers.length === 0) return <p className="text-xs text-gray-400">No tiers configured — set up tiers in Settings first.</p>;
            return (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {tiers.map((tier) => (
                  <div key={tier.name}>
                    <label className="block text-xs text-gray-500 mb-1">
                      {tier.label || tier.name}
                      <span className="text-gray-400 ml-1">
                        ({tier.max === 999999 ? "unlimited+" : `to ${(tier.max || 0).toLocaleString()}`})
                      </span>
                    </label>
                    <div className="flex items-center gap-1">
                      <input type="number" value={form.durationTiers[tier.name] || ""}
                        onChange={(e) => setForm((f) => ({ ...f, durationTiers: { ...f.durationTiers, [tier.name]: Number(e.target.value) || 0 } }))}
                        min="0" max="480" step="15" className="input-field py-1.5 text-sm w-full" placeholder="min" />
                      <span className="text-xs text-gray-400 flex-shrink-0">min</span>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()
        )}
      </div>
    </details>
  );
}

function TwilightToggle({ ctx }) {
  const { form, setForm } = ctx;
  return (
    <div className="flex items-center gap-3 pt-1">
      <input type="checkbox" id="isTwilight" checked={form.isTwilight || false}
        onChange={(e) => setForm((f) => ({ ...f, isTwilight: e.target.checked }))}
        className="rounded" />
      <label htmlFor="isTwilight" className="text-sm text-[#0F172A] cursor-pointer">
        Twilight service — triggers sunset-timed second appointment on booking
      </label>
    </div>
  );
}

function ActiveToggle({ ctx }) {
  const { form, field } = ctx;
  return (
    <div className="flex items-center gap-3 pt-1">
      <input type="checkbox" id="active" checked={form.active} onChange={field("active")} className="rounded" />
      <label htmlFor="active" className="text-sm text-[#0F172A] cursor-pointer">
        Active — show on booking page
      </label>
    </div>
  );
}

// ─── Purpose-built editors (one per product type) ───────────────────────────
function PackageEditor({ ctx }) {
  return (
    <>
      <CoreFields ctx={ctx} />
      <CategoriesField ctx={ctx} />
      <IncludedServicesSection ctx={ctx} />
      <MediaField ctx={ctx} />
      <PricingSection ctx={ctx} modes={["flat", "tiers", "quantity"]} showDeposit />
      <DurationSection ctx={ctx} />
      <TwilightToggle ctx={ctx} />
      <PayRateSection ctx={ctx} />
      <PhotographerSection ctx={ctx} />
      <ActiveToggle ctx={ctx} />
    </>
  );
}

function ServiceEditor({ ctx }) {
  return (
    <>
      <CoreFields ctx={ctx} />
      <CategoriesField ctx={ctx} />
      <MediaField ctx={ctx} />
      <PricingSection ctx={ctx} modes={["flat", "tiers", "quantity"]} showDeposit />
      <DurationSection ctx={ctx} />
      <TwilightToggle ctx={ctx} />
      <PayRateSection ctx={ctx} />
      <PhotographerSection ctx={ctx} />
      <ActiveToggle ctx={ctx} />
    </>
  );
}

function AddonEditor({ ctx }) {
  // Add-ons are compact: flat or by-quantity only. A fixed-price add-on never
  // shows a size/tier table. "By size" is offered only to keep editing a legacy
  // add-on that already had size tiers — otherwise it's hidden entirely.
  const legacyTiered = !!ctx.item?.priceTiers;
  const modes = legacyTiered ? ["flat", "tiers", "quantity"] : ["flat", "quantity"];
  return (
    <>
      <CoreFields ctx={ctx} />
      <CategoriesField ctx={ctx} />
      <ShowWithSection ctx={ctx} />
      <MediaField ctx={ctx} />
      <PricingSection ctx={ctx} modes={modes} showDeposit />
      <PayRateSection ctx={ctx} />
      <PhotographerSection ctx={ctx} />
      <ActiveToggle ctx={ctx} />
    </>
  );
}

function RetainerEditor({ ctx }) {
  return (
    <>
      <CoreFields ctx={ctx} />
      <CategoriesField ctx={ctx} />
      <RetainerBilling ctx={ctx} />
      <MediaField ctx={ctx} />
      <PricingSection ctx={ctx} modes={["flat"]} retainer />
      <ActiveToggle ctx={ctx} />
    </>
  );
}

// Export every product (all types) with its full info to a CSV the studio can
// keep, edit in a spreadsheet, or re-import. Runs entirely client-side.
function exportProductsToCsv(items) {
  const esc = (val) => {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // id → name lookup across every type, so "includes" / "show with" export as
  // human-readable names rather than opaque ids.
  const nameById = {};
  ["packages", "services", "addons", "retainers"].forEach((t) =>
    (items[t] || []).forEach((it) => { nameById[it.id] = it.name; })
  );
  const nameList = (ids) => (Array.isArray(ids) ? ids.map((id) => nameById[id] || id).join(" | ") : "");

  const headers = [
    "Type", "Name", "Description", "Active", "Featured", "Twilight",
    "Pricing Model", "Base Price", "Tier Prices", "Quantity Options",
    "Duration (min)", "Pay Rate", "Tagline", "Included Services", "Show With",
    "Billing Interval", "Media URLs",
  ];

  const singular = { packages: "Package", services: "Service", addons: "Add-on", retainers: "Retainer" };
  const rows = [];
  ["packages", "services", "addons", "retainers"].forEach((type) => {
    (items[type] || []).forEach((it) => {
      const model = it.quantityOptions?.length ? "Quantity options" : it.priceTiers ? "Tiered (by size)" : "Flat";
      const tierPrices = it.priceTiers
        ? Object.entries(it.priceTiers).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k}=$${v}`).join(" | ")
        : "";
      const qtyOptions = it.quantityOptions?.length
        ? it.quantityOptions.map((o) => `${o.label}=$${o.price}`).join(" | ")
        : "";
      rows.push([
        singular[type], it.name || "", it.description || "",
        it.active === false ? "No" : "Yes",
        it.featured ? "Yes" : "No",
        it.isTwilight ? "Yes" : "No",
        model,
        it.price != null ? `$${it.price}` : "",
        tierPrices, qtyOptions,
        it.duration != null ? it.duration : "",
        it.payRate != null ? `$${it.payRate}` : "",
        it.tagline || "",
        nameList(it.includes),
        nameList(it.showWith),
        type === "retainers" ? (it.billingInterval || "month") : "",
        Array.isArray(it.mediaUrls) ? it.mediaUrls.join(" | ") : "",
      ].map(esc).join(","));
    });
  });

  const csv  = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url;
  a.download = `products-export-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── Product row ──────────────────────────────────────────────────────────────
function ProductRow({ item, type, extraInfo, onEdit, onToggleActive, onDuplicate, selectable, selected, onSelectToggle, reorderable, canMoveUp, canMoveDown, onMoveUp, onMoveDown, dragging, dropTarget, onDragStart, onDragEnterRow, onDropRow, onDragEndRow }) {
  const tierVals = item.priceTiers ? Object.values(item.priceTiers).filter(v => v > 0) : [];
  const optVals  = item.quantityOptions?.length ? item.quantityOptions.map((o) => Number(o.price)).filter((v) => v > 0) : [];
  const intervalSuffix = type === "retainers"
    ? { month: "/mo", quarter: "/qtr", year: "/yr" }[item.billingInterval || "month"]
    : "";
  const fromPrice = type === "retainers"
    ? `${fmtMoney(item.price || 0)}${intervalSuffix}`
    : optVals.length > 0
      ? `From ${fmtMoney(Math.min(...optVals))}`
      : item.priceTiers
        ? tierVals.length > 0 ? `From ${fmtMoney(Math.min(...tierVals))}` : "Tier pricing"
        : fmtMoney(item.price || 0);

  // Per-tier / per-option price breakdown shown on hover over the price cell.
  const priceBreakdown = optVals.length > 0 && item.quantityOptions?.length
    ? item.quantityOptions
        .filter((o) => Number(o.price) > 0)
        .map((o) => ({ label: o.label || "Option", price: Number(o.price) }))
    : (item.priceTiers
        ? Object.entries(item.priceTiers)
            .filter(([, v]) => Number(v) > 0)
            .map(([name, v]) => ({ label: name, price: Number(v) }))
        : []);

  const [hovered, setHovered] = useState(false);
  return (
    <div className="flex items-center gap-4 px-4 py-3 transition-colors"
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        background: dropTarget ? "rgb(52 134 207 / 0.08)" : hovered ? "rgb(15 23 42 / 0.022)" : "transparent",
        opacity: dragging ? 0.4 : 1,
        borderTop: dropTarget ? "2px solid #3486cf" : "2px solid transparent",
      }}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onDragOver={reorderable ? (e) => { e.preventDefault(); onDragEnterRow?.(); } : undefined}
      onDrop={reorderable ? (e) => { e.preventDefault(); onDropRow?.(); } : undefined}>
      {/* Bulk-select checkbox */}
      {selectable && (
        <input type="checkbox" checked={!!selected} onChange={onSelectToggle}
          className="rounded border-gray-300 text-[#3486cf] flex-shrink-0 w-4 h-4 cursor-pointer" />
      )}
      {/* Reorder controls — drag handle + up/down arrows */}
      {reorderable && (
        <div className="flex items-center flex-shrink-0 -my-1">
          <div
            draggable
            onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; onDragStart?.(); }}
            onDragEnd={() => onDragEndRow?.()}
            title="Drag to reorder"
            className="cursor-grab active:cursor-grabbing text-gray-300 hover:text-gray-500 px-1 select-none leading-none"
            style={{ touchAction: "none" }}>
            <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
              <circle cx="3" cy="3" r="1.4" /><circle cx="9" cy="3" r="1.4" />
              <circle cx="3" cy="9" r="1.4" /><circle cx="9" cy="9" r="1.4" />
              <circle cx="3" cy="15" r="1.4" /><circle cx="9" cy="15" r="1.4" />
            </svg>
          </div>
          <div className="flex flex-col" title="Reorder">
            <button onClick={() => onMoveUp?.()} disabled={!canMoveUp}
              className="text-gray-300 hover:text-gray-600 disabled:opacity-20 leading-none text-[11px] px-1">▲</button>
            <button onClick={() => onMoveDown?.()} disabled={!canMoveDown}
              className="text-gray-300 hover:text-gray-600 disabled:opacity-20 leading-none text-[11px] px-1">▼</button>
          </div>
        </div>
      )}
      {/* Thumb + Name — click anywhere here to edit (or select in bulk mode) */}
      <button
        type="button"
        onClick={() => (selectable ? onSelectToggle?.() : onEdit(item))}
        title={selectable ? "Select" : "Click to edit"}
        className="flex items-center gap-4 flex-1 min-w-0 text-left group cursor-pointer">
        {/* Thumb */}
        <div className="w-12 h-12 rounded-xl bg-gray-100 overflow-hidden flex-shrink-0">
          {item.thumbnailUrl
            ? <img src={item.thumbnailUrl} alt="" className="w-full h-full object-cover" />
            : <div className="w-full h-full flex items-center justify-center text-lg opacity-20">🏠</div>
          }
        </div>

        {/* Name */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold text-[#0F172A] truncate group-hover:text-[#3486cf] transition-colors">{item.name}</p>
            {type === "packages" && item.featured && (
              <span className="text-xs px-1.5 py-0.5 bg-gold/20 text-gold-dark rounded-xl font-medium flex-shrink-0">
                Featured
              </span>
            )}
          </div>
          {item.description && (
            <p className="text-xs text-gray-400 truncate mt-0.5">{stripMarkdown(item.description)}</p>
          )}
        </div>
      </button>

      {/* Extra info column */}
      <div className="w-32 flex-shrink-0 text-right">
        {extraInfo && (
          <span className="text-xs text-gray-400">{extraInfo}</span>
        )}
      </div>

      {/* Price — hover to see each tier / option price */}
      <div className="relative flex-shrink-0 w-28 text-right group/price">
        <p className={`text-sm font-semibold text-[#3486cf] ${priceBreakdown.length > 0 ? "cursor-help border-b border-dashed border-[#3486cf]/30 inline-block" : ""}`}>
          {fromPrice}
        </p>
        {priceBreakdown.length > 0 && (
          <div className="pointer-events-none absolute right-0 top-full mt-1.5 z-20 hidden group-hover/price:block text-left bg-white border border-gray-200 rounded-xl shadow-lg px-3 py-2 min-w-[10rem]">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">
              {optVals.length > 0 && item.quantityOptions?.length ? "Options" : "Tier pricing"}
            </p>
            {priceBreakdown.map((b, i) => (
              <div key={i} className="flex items-center justify-between gap-4 text-xs py-0.5">
                <span className="text-gray-600 truncate">{b.label}</span>
                <span className="font-semibold text-[#0F172A]">{fmtMoney(b.price)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Active toggle */}
      <div
        onClick={() => onToggleActive(item)}
        className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer flex-shrink-0 ${item.active !== false ? "bg-[#3486cf]" : "bg-gray-300"}`}
      >
        <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${item.active !== false ? "translate-x-4" : "translate-x-0.5"}`} />
      </div>

      {/* Actions */}
      <div className="flex gap-1.5 flex-shrink-0">
        <button onClick={() => onDuplicate(item)}
          title="Duplicate"
          className="text-xs font-medium text-[#0F172A] border border-gray-300 px-2.5 py-1.5 rounded-xl hover:bg-gray-50 hover:border-gray-400 transition-colors">
          Copy
        </button>
        <button onClick={() => onEdit(item)}
          className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-3 py-1.5 rounded-xl hover:bg-[#3486cf]/5">
          Edit
        </button>
      </div>
    </div>
  );
}

// ─── Import Pricing Button ────────────────────────────────────────────────────
function ImportPricingButton({ onImport, activeType, pricingConfig }) {
  const [open,       setOpen]       = useState(false);
  const [url,        setUrl]        = useState("");
  const [text,       setText]       = useState("");
  const [csvFile,    setCsvFile]    = useState(null);
  const [useTiers,   setUseTiers]   = useState(false);
  const [importing,  setImporting]  = useState(false);
  const [msg,        setMsg]        = useState("");
  const [mode,       setMode]       = useState("csv"); // "csv" | "text" | "url"
  const [preview,    setPreview]    = useState(null);  // { items, tierDefs, tiersDiffer }
  const [previewContent, setPreviewContent] = useState("");
  const [syncTiers,  setSyncTiers]  = useState(false);
  const csvInputRef = useRef(null);

  function getTiers() {
    if (pricingConfig?.tiers?.length) return pricingConfig.tiers;
    return [
      { name: "Tiny",   label: "Under 800 sqft" },
      { name: "Small",  label: "801–2,500 sqft" },
      { name: "Medium", label: "2,501–4,000 sqft" },
      { name: "Large",  label: "4,001–6,000 sqft" },
      { name: "XL",     label: "6,001–8,500 sqft" },
      { name: "XXL",    label: "8,500+ sqft" },
    ];
  }

  function csvEscape(val) {
    const s = String(val ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function downloadTemplate() {
    const tiers = getTiers();

    // Build tier column headers: Price_Tiny_Under_800 style using label if available
    const tierCols = tiers.map((t) => {
      const safeName  = t.name.replace(/\s+/g, "_");
      const safeLabel = (t.label || "").replace(/[,\s–\-]+/g, "_").replace(/[^a-zA-Z0-9_]/g, "").replace(/_+/g, "_").replace(/^_|_$/, "");
      return safeLabel ? `Price_${safeName}_${safeLabel}` : `Price_${safeName}`;
    });

    const baseHeaders    = ["Category", "Service Name", "Pricing Model", "Fixed Price / Unit"];
    const featureHeaders = ["Badge", "Tier Tag", "Marketing Summary", "Feature List", "Image URL"];
    const headers        = [...baseHeaders, ...tierCols, ...featureHeaders];

    function row(category, name, model, fixedPrice, tierPrices, badge, tag, marketing, features, img) {
      const tierVals = tiers.map((t, i) => tierPrices[i] || "");
      return [category, name, model, fixedPrice, ...tierVals, badge, tag, marketing, features, img].map(csvEscape).join(",");
    }

    const rows = [
      row("Package",   "Standard Shoot",          "TIER_BASED", "", [199,249,299,399,499,599], "",             "Photos · Drone",       "Professional coverage ready to publish within 24 hours.|Photos delivered within 24 hours", "25 edited photos|Drone footage|Professional editing", ""),
      row("Package",   "Premium Package",          "TIER_BASED", "", [399,499,599,699,799,999], "Most Popular", "Photos · Drone · Twilight", "Luxury photography with real twilight.|Photos 24hrs · Twilight scheduled at dusk",  "Luxury photography|Drone|Real twilight|Editing",       ""),
      row("A La Carte","Classic Photography",      "TIER_BASED", "", [250,275,325,375,475,525], "",             "",                     "Full interior and exterior coverage for MLS.|Delivered within 24 hours",                "Full coverage|Blue sky replacement|Professional editing", ""),
      row("A La Carte","Drone Photos",             "TIER_BASED", "", [299,299,299,299,299,299], "",             "",                     "Aerial exterior coverage from multiple angles.",                                        "~15 images from varied altitudes|24 hour turnaround",  ""),
      row("A La Carte","Cinematic Video",          "TIER_BASED", "", [375,475,525,599,699,850], "",             "",                     "60-second horizontal video with drone footage.",                                        "60 seconds|Drone included|Delivered within 72 hours",  ""),
      row("Add-On",    "Property Outlines",        "FIXED",      "$39 per image", [], "", "", "Boundary lines overlaid on drone media.", "Per image pricing",        ""),
      row("Add-On",    "Digital Twilight Image",   "FIXED",      "$49 per image", [], "", "", "Warm curb appeal without rescheduling.",  "48 hour delivery",         ""),
      row("Add-On",    "Single Property Website",  "FIXED",      "$79.99",        [], "", "", "All media and property info in one link.", "",                        ""),
      row("Add-On",    "Rush Turnaround",          "FIXED",      "$399",          [], "", "", "Photos by 8:30pm for shoots starting by 1:30pm.", "",                ""),
    ];

    const csv  = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = "products_template.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport() {
    let content = "";
    if (mode === "csv") {
      if (!csvFile) { setMsg("Please select a CSV file."); return; }
      content = await csvFile.text();
    } else {
      content = mode === "url" ? url.trim() : text.trim();
    }
    if (!content) return;

    setImporting(true); setMsg("");
    try {
      const token = await auth.currentUser.getIdToken();
      // CSV → review a preview first (and offer tier sync). AI modes import directly.
      if (mode === "csv") {
        const res = await fetch("/api/dashboard/products/import", {
          method:  "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body:    JSON.stringify({ mode, content, targetType: activeType, preview: true }),
        });
        const data = await res.json();
        if (res.ok && data.preview) {
          setPreview(data);
          setPreviewContent(content);
          setSyncTiers(!!data.tiersDiffer);
        } else {
          setMsg(data.error || "No items found. Check your file and try again.");
        }
        return;
      }
      const res = await fetch("/api/dashboard/products/import", {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ mode, content, targetType: activeType }),
      });
      const data = await res.json();
      if (res.ok && data.imported > 0) {
        setMsg(`✓ Imported ${data.imported} item${data.imported !== 1 ? "s" : ""}. They're saved as drafts — toggle Active when ready.`);
        if (onImport) onImport(data.items || {});
        setTimeout(close, 3500);
      } else {
        setMsg(data.error || "No items found. Check your file and try again.");
      }
    } catch {
      setMsg("Something went wrong. Please try again.");
    } finally {
      setImporting(false);
    }
  }

  async function confirmImport() {
    setImporting(true); setMsg("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/products/import", {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({
          mode: "csv", content: previewContent, targetType: activeType,
          applyTiers: syncTiers ? preview?.tierDefs : null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.imported > 0) {
        if (onImport) onImport(data.items || {});
        if (data.tiersApplied) {
          setMsg(`✓ Imported ${data.imported} items and updated your pricing tiers. Refreshing…`);
          setTimeout(() => window.location.reload(), 1300);
        } else {
          setMsg(`✓ Imported ${data.imported} item${data.imported !== 1 ? "s" : ""}. Saved as drafts — toggle Active when ready.`);
          setTimeout(close, 3000);
        }
      } else {
        setMsg(data.error || "Import failed. Please try again.");
      }
    } catch {
      setMsg("Something went wrong. Please try again.");
    } finally {
      setImporting(false);
    }
  }

  function close() { setOpen(false); setMsg(""); setUrl(""); setText(""); setCsvFile(null); setPreview(null); setPreviewContent(""); }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="btn-outline text-sm px-4 py-2 flex items-center gap-1.5">
        ↓ Import
      </button>
    );
  }

  const canImport = mode === "csv" ? !!csvFile : mode === "url" ? !!url.trim() : !!text.trim();

  return (
    <div className="modal-backdrop">
      <div className="absolute inset-0" onClick={close} />
      <div className="modal-card relative w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 flex items-center justify-between sticky top-0 bg-white z-10" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <h2 className="font-semibold text-[#0F172A] text-base">Import Products</h2>
          <button onClick={close} className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
        </div>
        <div className="p-6 space-y-4">

          {preview && (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-semibold text-[#0F172A] mb-1">Review before importing</p>
                <p className="text-xs text-gray-500">{preview.count} item{preview.count !== 1 ? "s" : ""} found. They&apos;ll be saved as inactive drafts.</p>
              </div>

              {/* Tier sync */}
              {preview.tierDefs?.length > 0 && (
                <div className={`rounded-lg border p-3 ${preview.tiersDiffer ? "border-amber-200 bg-amber-50" : "border-gray-200 bg-gray-50"}`}>
                  {preview.tiersDiffer ? (
                    <>
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input type="checkbox" checked={syncTiers} onChange={(e) => setSyncTiers(e.target.checked)} className="rounded mt-0.5" />
                        <span className="text-xs text-amber-900">
                          <strong>Update my square-footage tiers to match this file</strong> so the imported prices apply correctly.
                          <span className="block mt-1 text-amber-700">
                            New tiers: {preview.tierDefs.map((t) => t.name).join(", ")}
                          </span>
                        </span>
                      </label>
                    </>
                  ) : (
                    <p className="text-xs text-gray-500">Tier columns match your current tiers — prices will apply directly.</p>
                  )}
                </div>
              )}

              {/* Item preview */}
              <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-64 overflow-y-auto">
                {preview.items.map((it, i) => {
                  const tierVals = it.priceTiers ? Object.values(it.priceTiers).filter((v) => v > 0) : [];
                  const priceLabel = tierVals.length ? `From $${Math.min(...tierVals).toLocaleString()}` : `$${Number(it.price || 0).toLocaleString()}`;
                  return (
                    <div key={i} className="flex items-center gap-3 px-3 py-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-16 flex-shrink-0">
                        {it.type === "packages" ? "Package" : it.type === "addons" ? "Add-on" : "Service"}
                      </span>
                      <span className="text-sm text-[#0F172A] flex-1 truncate">{it.name}</span>
                      <span className="text-sm font-semibold text-[#3486cf] flex-shrink-0">{priceLabel}</span>
                    </div>
                  );
                })}
              </div>

              {msg && <p className={`text-sm ${msg.startsWith("✓") ? "text-green-600" : "text-red-500"}`}>{msg}</p>}

              <div className="flex gap-3">
                <button onClick={confirmImport} disabled={importing}
                  className="btn-primary px-6 py-2 text-sm flex-1 disabled:opacity-40">
                  {importing ? "Importing…" : `Import ${preview.count} item${preview.count !== 1 ? "s" : ""}`}
                </button>
                <button onClick={() => { setPreview(null); setMsg(""); }} disabled={importing} className="btn-outline px-4 py-2 text-sm">Back</button>
              </div>
            </div>
          )}

          {!preview && <>
          {/* Mode tabs */}
          <div className="flex border border-gray-200 rounded-xl overflow-hidden text-xs">
            {[["csv", "CSV File"], ["text", "Paste Text"], ["url", "From URL"], ["aryeo", "From Aryeo"]].map(([m, label]) => (
              <button key={m} onClick={() => setMode(m)}
                className={`px-4 py-2 flex-1 font-medium transition-colors ${mode === m ? "bg-[#3486cf] text-white" : "text-gray-500 hover:bg-gray-50"}`}>
                {label}
              </button>
            ))}
          </div>

          {/* CSV mode */}
          {mode === "csv" && (
            <div className="space-y-3">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-2">
                <p className="text-sm font-medium text-blue-800">Download the template, fill it in, then upload</p>
                <p className="text-xs text-blue-600 leading-relaxed">
                  Supports: <code className="bg-blue-100 px-1 rounded">Package</code>, <code className="bg-blue-100 px-1 rounded">A La Carte</code>, <code className="bg-blue-100 px-1 rounded">Add-On</code> as Category values.
                  Tier price columns are auto-detected — just include <code className="bg-blue-100 px-1 rounded">Price_*</code> columns.
                  {pricingConfig?.tiers?.length
                    ? ` Your template uses your configured tiers: ${getTiers().map(t => t.name).join(", ")}.`
                    : " Go to Settings → Pricing Tiers to configure your tier names."}
                </p>
                <button onClick={downloadTemplate}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2">
                  ↓ Download CSV template
                </button>
                <p className="text-[11px] text-blue-600/80 leading-relaxed pt-1">
                  Coming from <strong>Aryeo</strong> or <strong>HD Photo Hub</strong>? Export your services/pricing to CSV there and upload it
                  here — common column names (Title, Cost, Description, etc.) are recognized automatically. You&apos;ll preview everything before it saves.
                </p>
              </div>

              <div>
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                />
                <button onClick={() => csvInputRef.current?.click()}
                  className={`w-full border-2 border-dashed rounded-lg py-6 text-center transition-colors ${
                    csvFile ? "border-emerald-300 bg-emerald-50" : "border-gray-200 hover:border-gray-300 bg-gray-50"
                  }`}>
                  {csvFile ? (
                    <span className="text-sm font-medium text-emerald-700">{csvFile.name}</span>
                  ) : (
                    <span className="text-sm text-gray-400">Click to select your CSV file</span>
                  )}
                </button>
                {csvFile && (
                  <button onClick={() => setCsvFile(null)} className="text-xs text-gray-400 hover:text-red-500 mt-1">
                    Remove file
                  </button>
                )}
              </div>
            </div>
          )}

          {/* URL mode */}
          {mode === "url" && (
            <div className="space-y-2">
              <p className="text-sm text-gray-500">Paste your pricing page URL. AI will extract services and packages.</p>
              <input type="url" value={url} onChange={(e) => setUrl(e.target.value)}
                className="input-field w-full" placeholder="https://yourwebsite.com/pricing" />
            </div>
          )}

          {/* Text mode */}
          {mode === "text" && (
            <div className="space-y-2">
              <p className="text-sm text-gray-500">Paste any pricing text — from your website, a PDF, or anywhere. AI will parse it.</p>
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8}
                className="input-field w-full text-sm font-mono"
                placeholder={"Real Estate Photography — $299\n• 25 edited photos\n• Delivered in 24 hours\n\nDrone Add-on — $149\n• 10 aerial shots..."} />
            </div>
          )}

          {/* Aryeo mode — full connect/import flow with its own buttons */}
          {mode === "aryeo" && (
            <AryeoImport onImported={() => setTimeout(() => window.location.reload(), 1200)} />
          )}

          {mode !== "aryeo" && (<>
            {msg && <p className={`text-sm ${msg.startsWith("✓") ? "text-green-600" : "text-red-500"}`}>{msg}</p>}

            <div className="flex gap-3">
              <button onClick={handleImport} disabled={importing || !canImport}
                className="btn-primary px-6 py-2 text-sm flex-1 disabled:opacity-40">
                {importing ? "Working…" : mode === "csv" ? "Review →" : "Import"}
              </button>
              <button onClick={close} className="btn-outline px-4 py-2 text-sm">Cancel</button>
            </div>
            <p className="text-xs text-gray-400">
              All imported items are saved as inactive drafts. Toggle them Active when you're ready to publish.
            </p>
          </>)}
          </>}
        </div>
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProductCatalog({ activeType: activeTypeProp, onTypeChange } = {}) {
  const toast = useToast();
  // The demo only populates Services (a small generic set), so land there rather
  // than on an empty Packages tab. Real users always start on Packages.
  // activeType is now URL-driven by the Booking Setup shell; fall back to local
  // defaults when rendered without props.
  const activeType = activeTypeProp || (isDemo() ? "services" : "packages");
  const setActiveType = (t) => onTypeChange?.(t);
  const [bulkOpen,    setBulkOpen]    = useState(false);
  const [bulkPhotogs, setBulkPhotogs] = useState([]);
  const [bulkMode,    setBulkMode]    = useState("add"); // "add" | "remove" | "set"
  const [bulkSaving,  setBulkSaving]  = useState(false);
  const [bulkCatOpen,  setBulkCatOpen]  = useState(false);
  const [bulkCats,     setBulkCats]     = useState([]);   // category keys selected
  const [bulkCatMode,  setBulkCatMode]  = useState("add"); // "add" | "remove" | "set"
  const [bulkCatSaving, setBulkCatSaving] = useState(false);
  const [items,       setItems]       = useState({ packages: [], services: [], addons: [], retainers: [] });
  const [loading,     setLoading]     = useState(true);
  const [editing,     setEditing]     = useState(null);
  const [search,      setSearch]      = useState("");
  const [teamMembers, setTeamMembers] = useState([]);
  const [pricingConfig, setPricingConfig] = useState(null);
  const [tenant, setTenant] = useState(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [dragId,     setDragId]     = useState(null); // item being dragged
  const [dragOverId, setDragOverId] = useState(null); // row currently under the cursor

  // When the owner personally shoots, they're an assignable photographer too —
  // same "__owner__" identity used everywhere else (schedule, service areas).
  const assignablePhotographers = (() => {
    const list = [...(teamMembers || [])];
    if (tenant?.ownerShoots !== false && !list.some((m) => m.id === "__owner__")) {
      list.unshift({ id: "__owner__", name: tenant?.ownerName || tenant?.businessName || "You", color: tenant?.branding?.primaryColor || "#3486cf", role: "photographer" });
    }
    return list;
  })();

  const getToken = () => auth.currentUser?.getIdToken();

  useEffect(() => {
    async function load() {
      if (isDemo()) {
        const d = getDemoProducts();
        setItems(d.items);
        setTeamMembers(d.teamMembers);
        setPricingConfig(d.pricingConfig);
        setLoading(false);
        return;
      }
      const token = await getToken();
      const [pkgRes, svcRes, adnRes, retRes, teamRes, tenantRes] = await Promise.all([
        fetch("/api/dashboard/products?type=packages",  { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/products?type=services",  { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/products?type=addons",    { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/products?type=retainers", { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/team",                    { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/tenant",                  { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      const [pkgData, svcData, adnData, retData, teamData, tenantData] = await Promise.all([
        pkgRes.json(), svcRes.json(), adnRes.json(), retRes.json(), teamRes.json(), tenantRes.json(),
      ]);
      setItems({
        packages:  pkgData.items || [],
        services:  svcData.items || [],
        addons:    adnData.items || [],
        retainers: retData.items || [],
      });
      setTeamMembers(teamData.members || []);
      setPricingConfig(tenantData.tenant?.pricingConfig || null);
      setTenant(tenantData.tenant || null);
      setLoading(false);
    }
    // In demo mode there's no signed-in user, so the auth-gated call below never
    // fires — run load() directly so the demo's sample products still render.
    if (isDemo()) { load(); return; }
    auth.currentUser?.getIdToken().then(() => load());
  }, []);

  async function saveItem(payload, formType) {
    const token = await getToken();
    const { item, type: editingType } = editing;
    const type = formType || editingType;

    if (item) {
      const res = await fetch(`/api/dashboard/products/${item.id}?type=${editingType}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || `Save failed (${res.status}). Please try again.`, "error");
        return;
      }
      setItems((prev) => ({
        ...prev,
        [editingType]: prev[editingType].map((i) => (i.id === item.id ? { ...i, ...payload, id: item.id } : i)),
      }));
    } else {
      const res = await fetch(`/api/dashboard/products?type=${type}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || `Save failed (${res.status}). Please try again.`, "error");
        return;
      }
      const data = await res.json();
      setItems((prev) => ({ ...prev, [type]: [...prev[type], data.item] }));
    }

    setEditing(null);
    toast("Saved successfully.");
  }

  async function deleteItem() {
    const token = await getToken();
    const { item, type } = editing;
    await fetch(`/api/dashboard/products/${item.id}?type=${type}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    setItems((prev) => ({ ...prev, [type]: prev[type].filter((i) => i.id !== item.id) }));
    setEditing(null);
    toast("Product deleted.");
  }

  function toggleSelect(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }
  function exitSelectMode() {
    setSelectMode(false); setSelectedIds(new Set());
    setBulkOpen(false); setBulkPhotogs([]);
    setBulkCatOpen(false); setBulkCats([]);
  }

  async function bulkDelete() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (!window.confirm(`Delete ${ids.length} ${TYPE_META[activeType].label.toLowerCase()}? This cannot be undone.`)) return;
    setBulkDeleting(true);
    const token = await getToken();
    const results = await Promise.allSettled(
      ids.map((id) => fetch(`/api/dashboard/products/${id}?type=${activeType}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      }))
    );
    const deleted = ids.filter((_, i) => results[i].status === "fulfilled" && results[i].value.ok);
    setItems((prev) => ({ ...prev, [activeType]: prev[activeType].filter((i) => !deleted.includes(i.id)) }));
    setBulkDeleting(false);
    exitSelectMode();
    toast(deleted.length === ids.length
      ? `Deleted ${deleted.length} ${TYPE_META[activeType].label.toLowerCase()}.`
      : `Deleted ${deleted.length} of ${ids.length}. Some couldn't be removed — try again.`,
      deleted.length === ids.length ? "success" : "error");
  }

  async function moveItem(item, dir) {
    const type = activeType;
    const ordered = [...(items[type] || [])].sort((a, b) => (a.sortOrder ?? 1e9) - (b.sortOrder ?? 1e9));
    const idx = ordered.findIndex((i) => i.id === item.id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= ordered.length) return;
    [ordered[idx], ordered[swap]] = [ordered[swap], ordered[idx]];
    const withOrder = ordered.map((i, n) => ({ ...i, sortOrder: n }));
    setItems((prev) => ({ ...prev, [type]: withOrder }));
    try {
      const token = await getToken();
      await fetch("/api/dashboard/products/reorder", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type, orderedIds: withOrder.map((i) => i.id) }),
      });
    } catch { toast("Couldn't save the new order.", "error"); }
  }

  // Drag-and-drop reorder: drop the dragged item into the target's slot and
  // persist the whole new order.
  async function reorderByDrag(fromId, toId) {
    if (!fromId || fromId === toId) return;
    const type = activeType;
    const ordered = [...(items[type] || [])].sort((a, b) => (a.sortOrder ?? 1e9) - (b.sortOrder ?? 1e9));
    const from = ordered.findIndex((i) => i.id === fromId);
    const to   = ordered.findIndex((i) => i.id === toId);
    if (from < 0 || to < 0) return;
    const [moved] = ordered.splice(from, 1);
    ordered.splice(to, 0, moved);
    const withOrder = ordered.map((i, n) => ({ ...i, sortOrder: n }));
    setItems((prev) => ({ ...prev, [type]: withOrder }));
    try {
      const token = await getToken();
      await fetch("/api/dashboard/products/reorder", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type, orderedIds: withOrder.map((i) => i.id) }),
      });
    } catch { toast("Couldn't save the new order.", "error"); }
  }

  async function duplicateItem(item, type) {
    const token = await getToken();
    const { id: _id, ...rest } = item;
    const copy = { ...rest, name: `${item.name} (copy)` };
    const res  = await fetch(`/api/dashboard/products?type=${type}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(copy),
    });
    const data = await res.json();
    setItems((prev) => ({ ...prev, [type]: [...prev[type], data.item] }));
    toast("Product duplicated.");
  }

  async function toggleActive(item, type) {
    const token = await getToken();
    const newActive = item.active === false ? true : false;
    await fetch(`/api/dashboard/products/${item.id}?type=${type}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...item, active: newActive }),
    });
    setItems((prev) => ({
      ...prev,
      [type]: prev[type].map((i) => (i.id === item.id ? { ...i, active: newActive } : i)),
    }));
  }

  // All hooks must be before any early return
  const serviceUsage = useMemo(() => {
    const map = {};
    items.services.forEach((svc) => {
      map[svc.id] = items.packages.filter((p) => p.includes?.includes(svc.id)).length;
    });
    return map;
  }, [items]);

  async function applyBulkPhotographers() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBulkSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/products/bulk-assign", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type: activeType, itemIds: ids, photographerIds: bulkPhotogs, mode: bulkMode }),
      });
      const d = await res.json();
      if (res.ok) {
        // Reflect locally without a full reload — only the selected rows.
        const sel = new Set(ids);
        setItems((prev) => ({
          ...prev,
          [activeType]: (prev[activeType] || []).map((it) => {
            if (!sel.has(it.id)) return it;
            const cur = Array.isArray(it.assignedPhotographers) ? it.assignedPhotographers : [];
            let next;
            if (bulkMode === "add")    next = [...new Set([...cur, ...bulkPhotogs])];
            else if (bulkMode === "remove") next = cur.filter((id) => !bulkPhotogs.includes(id));
            else next = [...bulkPhotogs];
            return { ...it, assignedPhotographers: next };
          }),
        }));
        toast(`Updated ${d.updated} ${TYPE_META[activeType].label.toLowerCase()}.`);
        setBulkOpen(false); setBulkPhotogs([]);
      } else {
        toast(d.error || "Bulk update failed.", "error");
      }
    } catch { toast("Something went wrong.", "error"); }
    finally { setBulkSaving(false); }
  }

  async function applyBulkCategories() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBulkCatSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/products/bulk-assign", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type: activeType, itemIds: ids, field: "categories", categoryKeys: bulkCats, mode: bulkCatMode }),
      });
      const d = await res.json();
      if (res.ok) {
        const sel = new Set(ids);
        setItems((prev) => ({
          ...prev,
          [activeType]: (prev[activeType] || []).map((it) => {
            if (!sel.has(it.id)) return it;
            const cur = Array.isArray(it.categories) ? it.categories : [];
            let next;
            if (bulkCatMode === "add")    next = [...new Set([...cur, ...bulkCats])];
            else if (bulkCatMode === "remove") next = cur.filter((k) => !bulkCats.includes(k));
            else next = [...new Set(bulkCats)];
            return { ...it, categories: next };
          }),
        }));
        toast(`Updated ${d.updated} ${TYPE_META[activeType].label.toLowerCase()}.`);
        setBulkCatOpen(false); setBulkCats([]);
      } else {
        toast(d.error || "Bulk update failed.", "error");
      }
    } catch { toast("Something went wrong.", "error"); }
    finally { setBulkCatSaving(false); }
  }

  const current = useMemo(() => {
    const list = [...(items[activeType] || [])].sort((a, b) => (a.sortOrder ?? 1e9) - (b.sortOrder ?? 1e9));
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter((i) =>
      i.name?.toLowerCase().includes(q) ||
      i.description?.toLowerCase().includes(q) ||
      i.tagline?.toLowerCase().includes(q)
    );
  }, [items, activeType, search]);

  if (loading) return (
    <div className="p-8 flex justify-center h-64 items-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );

  const addonTriggerLabel = (addon) => {
    const count = addon.showWith?.length || 0;
    if (count === 0) return "Always shown";
    return `${count} trigger${count !== 1 ? "s" : ""}`;
  };

  const packageServicesLabel = (pkg) => {
    const count = pkg.includes?.length || 0;
    return count > 0 ? `${count} service${count !== 1 ? "s" : ""}` : null;
  };

  const getExtraInfo = (item) => {
    if (activeType === "services") {
      const n = serviceUsage[item.id] || 0;
      const pkgStr = n > 0 ? `${n} pkg` : "No packages";
      const durStr = item.duration ? `${item.duration} min` : null;
      return durStr ? `${pkgStr} · ${durStr}` : pkgStr;
    }
    if (activeType === "addons")    return addonTriggerLabel(item);
    if (activeType === "packages")  return packageServicesLabel(item);
    if (activeType === "retainers") return intervalLabel(item.billingInterval || "month");
    return null;
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>Product Catalog</h2>
          <p className="page-subtitle" style={{ marginTop: 2 }}>Customize the packages, services, add-ons, and retainers that appear on your booking page</p>
        </div>
        <div className="flex items-center gap-2">
          {current.length > 0 && (
            selectMode ? (
              <button onClick={exitSelectMode}
                className="text-sm px-4 py-2 rounded-xl border border-gray-200 text-gray-600 hover:border-gray-300 transition-colors">
                Done
              </button>
            ) : (
              <button onClick={() => setSelectMode(true)}
                className="text-sm px-4 py-2 rounded-xl border border-gray-200 text-gray-600 hover:border-gray-300 transition-colors">
                Select
              </button>
            )
          )}
          {(items.packages.length + items.services.length + items.addons.length + items.retainers.length) > 0 && (
            <button
              onClick={() => exportProductsToCsv(items)}
              title="Download every product (all types) as a CSV"
              className="text-sm px-4 py-2 rounded-xl border border-gray-200 text-gray-600 hover:border-gray-300 transition-colors flex items-center gap-2">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Export
            </button>
          )}
          <ImportPricingButton
            onImport={(imported) => {
              setItems((prev) => ({
                packages:  [...(imported.packages  || []), ...prev.packages],
                services:  [...(imported.services  || []), ...prev.services],
                addons:    [...(imported.addons    || []), ...prev.addons],
                retainers: [...(imported.retainers || []), ...prev.retainers],
              }));
            }}
            activeType={activeType}
            pricingConfig={pricingConfig}
          />
          <button
            onClick={() => setEditing({ item: null, type: activeType })}
            className="btn-primary text-sm px-5 py-2 flex items-center gap-2"
          >
            <span className="text-lg leading-none">+</span>
            New Item
          </button>
        </div>
      </div>

      {/* Type tabs — scrolls horizontally on phones instead of overflowing */}
      <div className="flex gap-1 mb-4 overflow-x-auto whitespace-nowrap" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
        {Object.entries(TYPE_META).map(([type, meta]) => (
          <button key={type} onClick={() => { setActiveType(type); setSearch(""); }}
            className={`flex-shrink-0 px-5 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              activeType === type ? "border-[#3486cf] text-[#3486cf]" : "border-transparent text-gray-500 hover:text-gray-700"
            }`}>
            {meta.label}
            <span className={`ml-1.5 text-xs ${activeType === type ? "text-gray-500" : "text-gray-400"}`}>({items[type].length})</span>
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative mb-4 max-w-sm">
        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          type="text"
          placeholder={`Search ${TYPE_META[activeType].label.toLowerCase()}…`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="input-field pl-9 text-sm"
        />
      </div>

      {/* Bulk selection bar — one place to act on checked items:
          assign photographers, set categories, or delete. */}
      {selectMode && (() => {
        const n = selectedIds.size;
        const none = n === 0;
        const canPhotog = activeType !== "retainers" && assignablePhotographers.length > 0;
        const canCats = Array.isArray(tenant?.productCategories) && tenant.productCategories.length > 0;
        const actionBtn = (active) =>
          `text-sm font-semibold px-3.5 py-1.5 rounded-lg transition-colors disabled:opacity-40 ${
            active ? "bg-[#3486cf] text-white" : "bg-white/10 text-white hover:bg-white/20"}`;
        return (
        <div className="mb-3 rounded-xl bg-[#0F172A] text-white overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-2.5 flex-wrap">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox"
                checked={current.length > 0 && current.every((i) => selectedIds.has(i.id))}
                onChange={(e) => setSelectedIds(e.target.checked ? new Set(current.map((i) => i.id)) : new Set())}
                className="rounded" />
              Select all
            </label>
            <span className="text-sm text-white/60">{n} selected</span>
            <div className="flex-1" />
            {canPhotog && (
              <button onClick={() => { setBulkOpen((v) => !v); setBulkCatOpen(false); }} disabled={none}
                className={actionBtn(bulkOpen)}>Photographers</button>
            )}
            {canCats && (
              <button onClick={() => { setBulkCatOpen((v) => !v); setBulkOpen(false); }} disabled={none}
                className={actionBtn(bulkCatOpen)}>Categories</button>
            )}
            <button onClick={bulkDelete} disabled={none || bulkDeleting}
              className="text-sm font-semibold px-3.5 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 transition-colors disabled:opacity-40">
              {bulkDeleting ? "Deleting…" : `Delete${n ? ` (${n})` : ""}`}
            </button>
          </div>

          {/* Assign photographers to the selected items */}
          {bulkOpen && canPhotog && (
            <div className="bg-white text-[#0F172A] px-4 py-3.5 border-t border-white/10">
              <p className="text-xs text-gray-400 mb-3">Set which photographers can do the <strong>{none ? "selected" : `${n} selected`} {TYPE_META[activeType].label.toLowerCase()}</strong>.</p>
              <div className="flex flex-wrap gap-2 mb-3">
                {assignablePhotographers.map((m) => {
                  const on = bulkPhotogs.includes(m.id);
                  return (
                    <button key={m.id} type="button"
                      onClick={() => setBulkPhotogs((p) => on ? p.filter((x) => x !== m.id) : [...p, m.id])}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${on ? "bg-[#3486cf] text-white border-[#3486cf]" : "bg-white text-gray-600 border-gray-200 hover:border-gray-300"}`}>
                      {m.name}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={bulkMode} onChange={(e) => setBulkMode(e.target.value)} className="input-field text-sm w-auto">
                  <option value="add">Add to existing</option>
                  <option value="set">Replace with selected</option>
                  <option value="remove">Remove selected</option>
                </select>
                <button onClick={applyBulkPhotographers} disabled={none || bulkSaving || (bulkMode !== "set" && bulkPhotogs.length === 0)}
                  className="btn-primary text-sm px-5 py-2 disabled:opacity-50">
                  {bulkSaving ? "Applying…" : `Apply to ${n} selected`}
                </button>
              </div>
            </div>
          )}

          {/* Set booking-form categories on the selected items */}
          {bulkCatOpen && canCats && (
            <div className="bg-white text-[#0F172A] px-4 py-3.5 border-t border-white/10">
              <p className="text-xs text-gray-400 mb-3">Tag the <strong>{none ? "selected" : `${n} selected`} {TYPE_META[activeType].label.toLowerCase()}</strong> with booking-form categories. Categories control which products appear on each booking form.</p>
              <div className="flex flex-wrap gap-2 mb-3">
                {tenant.productCategories.map((c) => {
                  const on = bulkCats.includes(c.key);
                  return (
                    <button key={c.key} type="button"
                      onClick={() => setBulkCats((p) => on ? p.filter((x) => x !== c.key) : [...p, c.key])}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${on ? "bg-[#3486cf] text-white border-[#3486cf]" : "bg-white text-gray-600 border-gray-200 hover:border-gray-300"}`}>
                      {c.label || c.key}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={bulkCatMode} onChange={(e) => setBulkCatMode(e.target.value)} className="input-field text-sm w-auto">
                  <option value="add">Add to existing</option>
                  <option value="set">Replace with selected</option>
                  <option value="remove">Remove selected</option>
                </select>
                <button onClick={applyBulkCategories} disabled={none || bulkCatSaving || (bulkCatMode !== "set" && bulkCats.length === 0)}
                  className="btn-primary text-sm px-5 py-2 disabled:opacity-50">
                  {bulkCatSaving ? "Applying…" : `Apply to ${n} selected`}
                </button>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* Product list */}
      <div className="card-section overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-4 px-4 py-2 text-xs text-gray-400 uppercase tracking-[0.06em] font-medium"
          style={{ background: "var(--bg-subtle)", borderBottom: "1px solid var(--border-subtle)" }}>
          <div className="w-12 flex-shrink-0" />
          <div className="flex-1">Product</div>
          <div className="w-32 flex-shrink-0 text-right">
            {activeType === "services" ? "In packages" : activeType === "addons" ? "Triggers" : activeType === "retainers" ? "Billing" : "Services"}
          </div>
          <div className="w-28 flex-shrink-0 text-right">Price</div>
          <div className="w-9 flex-shrink-0 text-center">Active</div>
          <div className="w-24 flex-shrink-0 text-right">Actions</div>
        </div>

        {current.length === 0 ? (
          <div className="p-12 text-center text-gray-400">
            <p className="text-3xl mb-2">📦</p>
            {search ? (
              <p className="font-medium text-gray-500">No results for "{search}"</p>
            ) : (
              <>
                <p className="font-medium text-gray-500">No {TYPE_META[activeType].label.toLowerCase()} yet</p>
                <p className="text-sm mt-1">
                  {activeType === "retainers"
                    ? "Retainers let you offer monthly, quarterly, or annual recurring billing to clients."
                    : "Click \"+ New Item\" to add one."}
                </p>
              </>
            )}
          </div>
        ) : (
          current.map((item, idx) => (
            <ProductRow key={item.id} item={item} type={activeType}
              extraInfo={getExtraInfo(item)}
              onEdit={(i) => setEditing({ item: i, type: activeType })}
              onToggleActive={(i) => toggleActive(i, activeType)}
              onDuplicate={(i) => duplicateItem(i, activeType)}
              selectable={selectMode}
              selected={selectedIds.has(item.id)}
              onSelectToggle={() => toggleSelect(item.id)}
              reorderable={!search.trim() && !selectMode}
              canMoveUp={idx > 0}
              canMoveDown={idx < current.length - 1}
              onMoveUp={() => moveItem(item, -1)}
              onMoveDown={() => moveItem(item, 1)}
              dragging={dragId === item.id}
              dropTarget={dragOverId === item.id && dragId !== item.id}
              onDragStart={() => setDragId(item.id)}
              onDragEnterRow={() => setDragOverId(item.id)}
              onDropRow={() => { reorderByDrag(dragId, item.id); setDragId(null); setDragOverId(null); }}
              onDragEndRow={() => { setDragId(null); setDragOverId(null); }}
            />
          ))
        )}
      </div>

      <p className="text-xs text-gray-400 mt-4">
        Changes take effect immediately on your booking page. Active products are visible to clients.
      </p>

      {/* Edit / create modal */}
      {editing && (
        <ProductForm
          item={editing.item}
          type={editing.type}
          allServices={items.services}
          allPackages={items.packages}
          allAddons={items.addons}
          teamMembers={assignablePhotographers}
          pricingConfig={pricingConfig}
          tenant={tenant}
          categories={Array.isArray(tenant?.productCategories) ? tenant.productCategories : []}
          onSave={saveItem}
          onDelete={deleteItem}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
