"use client";

import { useState, useEffect } from "react";
import { useBookingStore } from "@/store/bookingStore";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";
import StepProgress from "@/components/booking/StepProgress";
import PlacesAutocomplete from "@/components/PlacesAutocomplete";
import { getMeasurementUnitLabel } from "@/lib/catalogUtils";
import { bookingAnalytics } from "@/lib/bookingAnalytics";

const PROPERTY_TYPES = [
  { value: "residential", label: "Residential" },
  { value: "condo",       label: "Condo / Townhome" },
  { value: "commercial",  label: "Commercial" },
  { value: "land",        label: "Land / Lot" },
  { value: "luxury",      label: "Luxury Estate" },
];

// Stage 1 of 4 — Property. The opening screen of the booking flow. Deliberately
// minimal: a single address autocomplete + the interior square footage. Once an
// address is chosen (or the customer opts into manual entry) the full address
// fields reveal, pre-filled and editable. No account required.
export default function PropertyClient({ slug, tenantId, tenantName, catalog, form = null }) {
  const router = useBookingNav();
  const preview = useBookingPreview();
  const isPreview = !!preview?.enabled;
  const {
    address, unit, city, state, zip, squareFootage, propertyType, notes, apn,
    lat, lng,
    setProperty, customFields, setCustomFields, setServiceZone,
    setTenant, setForm, nextStep,
  } = useBookingStore();

  // §5 — the form's APN toggle actually controls an optional parcel field here.
  // Enabled → show it; disabled → it isn't rendered or collected at all.
  const showApn = !!catalog?.bookingConfig?.enableApn;

  const [configFields,       setConfigFields]       = useState([]);
  const [fieldValues,        setFieldValues]        = useState(customFields || {});
  const [requireServiceArea, setRequireServiceArea] = useState(false);
  const [checking,           setChecking]           = useState(false);
  const [tenantCountry,      setTenantCountry]      = useState(catalog?.country || "US");
  const [zoneError,          setZoneError]          = useState(null);
  const [geocodeError,       setGeocodeError]       = useState(false);
  // Step 1 stays minimal by default: address + square footage only. Property
  // type and photographer notes are OFF unless a tenant opts in via
  // bookingConfig.fields ({ propertyType: true, notes: true }). Custom per-form
  // fields are controlled entirely by the form's own customFields config.
  const [shownFields,        setShownFields]        = useState({ propertyType: false, squareFootage: true, notes: false });
  // Progressive disclosure: the detail fields appear after an address is chosen,
  // or when the customer chooses manual entry, or when they already have one
  // (returning from a later step with city/zip already filled).
  const [detailsOpen,        setDetailsOpen]        = useState(false);

  // Initialize the store for the whole flow + configure fields from the catalog.
  useEffect(() => {
    setTenant(slug, tenantId, tenantName);
    setForm(form?.slug || null, form || null);
    if (!isPreview) bookingAnalytics.bookingStarted({ tenantId, form: form?.slug || null });

    if (Array.isArray(form?.customFields) && form.customFields.length) {
      setConfigFields(form.customFields);
    } else if (catalog?.bookingConfig?.customFields?.length) {
      setConfigFields(catalog.bookingConfig.customFields);
    }
    if (catalog?.bookingConfig?.fields) {
      setShownFields((f) => ({ ...f, ...catalog.bookingConfig.fields }));
    }
    setRequireServiceArea(!!catalog?.bookingConfig?.requireServiceArea);
    if (catalog?.country) setTenantCountry(catalog.country);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, tenantId, tenantName, form, catalog]);

  // Reveal the detail fields automatically when state already carries an address
  // (e.g. the customer navigated back from Services).
  useEffect(() => {
    if ((city && city.trim()) || (zip && zip.trim()) || (address && address.trim())) {
      setDetailsOpen(true);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleChange(e) {
    setProperty({ [e.target.name]: e.target.value });
    if (["address", "city", "state", "zip"].includes(e.target.name)) {
      setZoneError(null);
      setGeocodeError(false);
    }
  }

  function handleCustomField(id, value) {
    const updated = { ...fieldValues, [id]: value };
    setFieldValues(updated);
    if (setCustomFields) setCustomFields(updated);
  }

  const requiredCustom = configFields.filter((f) => f.required);
  const allRequiredFilled = requiredCustom.every((f) => String(fieldValues[f.id] ?? "").trim());

  // A form can mark the address optional (propertyRequired === false).
  const addressRequired = form ? form.propertyRequired !== false : true;
  const addressValid = addressRequired ? (address.trim() && city.trim() && zip.trim()) : true;

  // Square footage is a primary field, captured here. It is ALWAYS offered (so an
  // agent booking a shoot can always enter it, with no tenant setup) unless a
  // tenant explicitly turns the field off (bookingConfig.fields.squareFootage ===
  // false). It is only *required* for size-priced catalogs, and even then a form
  // can waive the requirement with requireSqft === false.
  const pricingMode  = catalog?.pricingConfig?.mode || "sqft";
  const needsSize    = pricingMode !== "flat";
  // The active booking form is authoritative: if it asks for square footage
  // (requireSqft !== false — the "Ask for square footage" toggle), the field is
  // shown even when the tenant's default field config hides it. Without a form,
  // fall back to the tenant field setting (bookingConfig.fields.squareFootage).
  const formWantsSqft = form ? form.requireSqft !== false : false;
  const showSqft     = formWantsSqft || shownFields.squareFootage !== false;
  const sqftRequired = showSqft && needsSize && form?.requireSqft !== false;
  const sqftValid    = sqftRequired ? String(squareFootage ?? "").trim() !== "" : true;
  const isValid      = addressValid && allRequiredFilled && sqftValid;

  const unitLabel = getMeasurementUnitLabel(catalog?.pricingConfig); // "sq ft" | "m²"
  const sizeLabel = catalog?.pricingConfig?.unit === "sqm" ? "Property size" : "Property square footage";
  const sizePlaceholder = catalog?.pricingConfig?.unit === "sqm" ? "e.g. 220" : "e.g. 2,400";

  // Reveal detail fields on an address pick or manual-entry request.
  const revealDetails = () => setDetailsOpen(true);

  async function handleContinue() {
    if (!isValid) return;

    // Preview mode: never hit the network or log analytics — just advance the
    // preview step so the editor can walk through the flow (§8).
    if (isPreview) { router.push(nextStep("property")); return; }

    if (requireServiceArea && addressRequired) {
      setChecking(true);
      setZoneError(null);
      setGeocodeError(false);
      try {
        const fullAddress = [address.trim(), city.trim(), state.trim(), zip.trim()]
          .filter(Boolean).join(", ");
        const res = await fetch(`/api/tenant-public/${slug}/check-service-area`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: fullAddress, lat, lng }),
        });
        const data = await res.json();

        if (data.geocodeError) { setGeocodeError(true); setChecking(false); return; }
        if (!data.covered)     { setZoneError(data.contact || {}); setChecking(false); return; }

        setServiceZone(data.assignedPhotographers || [], data.zoneName || null);
      } catch {
        // Network error — fail open
      }
      setChecking(false);
    }

    bookingAnalytics.propertyEntered({
      propertyType,
      squareFootage: Number(squareFootage) || null,
    });
    router.push(nextStep("property"));
  }

  const stateLabel = tenantCountry === "CA" ? "Province" : tenantCountry === "AU" ? "State/Territory" : "State";
  const zipLabel   = tenantCountry === "US" ? "ZIP" : "Postal Code";

  return (
    <>
      <StepProgress current="property" />
      <div className="max-w-xl mx-auto px-5 py-10 animate-fade-up">
        <div className="mb-7 text-center">
          <h1 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "#181B20", lineHeight: 1.08 }} className="mb-2.5">Let&apos;s book your shoot.</h1>
          <p className="font-body text-gray-500">Tell us a little about your listing to get started.</p>
        </div>

        <div className="card space-y-5">
          {/* Address — single autocomplete first, details reveal after a pick */}
          <div>
            <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
              Property address {addressRequired && <span className="text-red-400">*</span>}
            </label>
            <PlacesAutocomplete
              value={address}
              onChange={(val) => setProperty({ address: val })}
              onSelect={(parts) => {
                setProperty({
                  address: parts.address,
                  city:    parts.city,
                  state:   parts.state,
                  zip:     parts.zip,
                  lat:     parts.lat,
                  lng:     parts.lng,
                });
                setZoneError(null);
                setGeocodeError(false);
                revealDetails();
              }}
              placeholder="Enter property address"
            />
            {!detailsOpen && (
              <button type="button" onClick={revealDetails}
                className="text-xs font-medium mt-1.5 hover:underline"
                style={{ color: "var(--color-primary, #3486cf)" }}>
                Can&apos;t find it? Enter address manually
              </button>
            )}
          </div>

          {/* Revealed, pre-filled, editable detail fields */}
          {detailsOpen && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 animate-fade-up">
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Apt / Unit <span className="text-gray-400 font-normal">(opt.)</span>
                </label>
                <input name="unit" value={unit} onChange={handleChange} placeholder="Apt 4B" className="input-field" />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  City {addressRequired && <span className="text-red-400">*</span>}
                </label>
                <input name="city" value={city} onChange={handleChange} placeholder="San Diego" className="input-field" />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">{stateLabel}</label>
                <input name="state" value={state} onChange={handleChange}
                  placeholder={tenantCountry === "CA" ? "ON" : tenantCountry === "GB" ? "" : "CA"}
                  maxLength={tenantCountry === "US" ? 2 : 50} className="input-field uppercase" />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  {zipLabel} {addressRequired && <span className="text-red-400">*</span>}
                </label>
                <input name="zip" value={zip} onChange={handleChange}
                  placeholder={tenantCountry === "CA" ? "M5V 3A5" : tenantCountry === "GB" ? "SW1A 1AA" : tenantCountry === "AU" ? "2000" : "92101"}
                  maxLength={tenantCountry === "US" ? 5 : 10} className="input-field" />
              </div>
            </div>
          )}

          {/* Square footage — always visible primary field, with unit suffix */}
          {showSqft && (
            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                {sizeLabel}{" "}
                {sqftRequired && <span className="text-red-400">*</span>}
              </label>
              <div className="relative">
                <input name="squareFootage" value={squareFootage} onChange={handleChange}
                  placeholder={sizePlaceholder} type="number" inputMode="numeric"
                  className="input-field pr-14" />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-medium pointer-events-none">
                  {unitLabel}
                </span>
              </div>
              <p className="text-xs text-gray-400 mt-1">{needsSize ? "Interior size — we use this to show exact pricing on the next step." : "Interior size — helps your photographer prepare for the shoot."}</p>
            </div>
          )}

          {/* Optional, config-driven fields — only once an address is in play */}
          {detailsOpen && shownFields.propertyType && (
            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">Property type</label>
              <select name="propertyType" value={propertyType} onChange={handleChange} className="input-field">
                {PROPERTY_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
          )}

          {detailsOpen && configFields.map((field) => (
            <div key={field.id}>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                {field.label}
                {field.required
                  ? <span className="text-red-400 ml-1">*</span>
                  : <span className="text-gray-400 font-normal ml-1">(optional)</span>}
              </label>
              {field.type === "textarea" ? (
                <textarea value={fieldValues[field.id] || ""} rows={2}
                  onChange={(e) => handleCustomField(field.id, e.target.value)}
                  className="input-field resize-none" />
              ) : field.type === "select" ? (
                <select value={fieldValues[field.id] || ""}
                  onChange={(e) => handleCustomField(field.id, e.target.value)}
                  className="input-field">
                  <option value="">Select…</option>
                  {(field.options || []).map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              ) : field.type === "checkbox" ? (
                <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                  <input type="checkbox" checked={fieldValues[field.id] === "yes"}
                    onChange={(e) => handleCustomField(field.id, e.target.checked ? "yes" : "")} />
                  <span>{field.label}</span>
                </label>
              ) : (
                <input
                  type={field.type === "phone" ? "tel" : (["number", "email"].includes(field.type) ? field.type : "text")}
                  value={fieldValues[field.id] || ""}
                  onChange={(e) => handleCustomField(field.id, e.target.value)}
                  className="input-field" />
              )}
            </div>
          ))}

          {detailsOpen && showApn && (
            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                APN / Land Parcel number <span className="text-gray-400 font-normal ml-1">(optional)</span>
              </label>
              <input name="apn" value={apn || ""} onChange={handleChange}
                placeholder="Assessor's Parcel Number"
                className="input-field" />
              <p className="text-xs text-gray-400 mt-1">Helpful for land &amp; lot listings — leave blank if you don&apos;t have it.</p>
            </div>
          )}

          {detailsOpen && shownFields.notes && (
            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Notes for the photographer <span className="text-gray-400 font-normal ml-1">(optional)</span>
              </label>
              <textarea name="notes" value={notes} onChange={handleChange} rows={3}
                placeholder="Gate code, parking instructions, anything we should know..."
                className="input-field resize-none" />
            </div>
          )}
        </div>

        {geocodeError && (
          <div className="mt-4 bg-amber-50 border border-amber-200 rounded-lg p-4">
            <p className="text-sm font-medium text-amber-800">Address not recognized</p>
            <p className="text-xs text-amber-700 mt-1">Please double-check the address and try again.</p>
          </div>
        )}

        {zoneError && (
          <div className="mt-4 bg-red-50 border border-red-200 rounded-lg p-5">
            <p className="text-base font-semibold text-red-700 mb-1">Outside our service area</p>
            <p className="text-sm text-red-600 mb-3">
              Unfortunately, this address is outside the areas we currently serve. Please contact us to discuss your options.
            </p>
            {(zoneError.phone || zoneError.email) && (
              <div className="flex flex-col gap-1">
                {zoneError.phone && (
                  <a href={`tel:${zoneError.phone}`} className="inline-flex items-center gap-2 text-sm font-medium text-red-700 hover:underline">
                    {zoneError.phone}
                  </a>
                )}
                {zoneError.email && (
                  <a href={`mailto:${zoneError.email}`} className="inline-flex items-center gap-2 text-sm font-medium text-red-700 hover:underline">
                    {zoneError.email}
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-7">
          <button
            onClick={handleContinue}
            disabled={!isValid || checking || !!zoneError}
            className="btn-primary w-full flex items-center justify-center gap-2"
          >
            {checking && <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
            {checking ? "Checking…" : "View Services →"}
          </button>
          <p className="text-center text-xs text-gray-400 mt-3">No account required. No payment until checkout.</p>
        </div>
      </div>
    </>
  );
}
