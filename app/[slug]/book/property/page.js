"use client";

import { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
import StepProgress from "@/components/booking/StepProgress";
import PriceSummary from "@/components/booking/PriceSummary";
import PlacesAutocomplete from "@/components/PlacesAutocomplete";
import { getMeasurementUnitLabel } from "@/lib/catalogUtils";

const PROPERTY_TYPES = [
  { value: "residential", label: "Residential" },
  { value: "condo",       label: "Condo / Townhome" },
  { value: "commercial",  label: "Commercial" },
  { value: "land",        label: "Land / Lot" },
  { value: "luxury",      label: "Luxury Estate" },
];

export default function TenantPropertyPage() {
  const params = useParams();
  const router = useRouter();
  const {
    address, unit, city, state, zip, squareFootage, propertyType, notes,
    lat, lng,
    setProperty, customFields, setCustomFields, setServiceZone,
    formConfig, nextStep, prevStep,
  } = useBookingStore();

  const [configFields,       setConfigFields]       = useState([]);
  const [fieldValues,        setFieldValues]        = useState(customFields || {});
  const [requireServiceArea, setRequireServiceArea] = useState(false);
  const [checking,           setChecking]           = useState(false);
  const [tenantCountry,      setTenantCountry]      = useState("US");
  const [zoneError,          setZoneError]          = useState(null); // { contact }
  const [geocodeError,       setGeocodeError]       = useState(false);
  // Which built-in questions the studio shows (default all on).
  const [shownFields,        setShownFields]        = useState({ propertyType: true, squareFootage: true, notes: true });
  const [catalog,            setCatalog]            = useState(null);

  useEffect(() => {
    fetch(`/api/tenant-public/${params.slug}/catalog`)
      .then((r) => r.json())
      .then((data) => {
        setCatalog(data);
        // A booking form's own custom fields take precedence over the
        // tenant-wide defaults when a form is active.
        if (Array.isArray(formConfig?.customFields) && formConfig.customFields.length) {
          setConfigFields(formConfig.customFields);
        } else if (data.bookingConfig?.customFields?.length) {
          setConfigFields(data.bookingConfig.customFields);
        }
        if (data.bookingConfig?.fields) {
          setShownFields((f) => ({ ...f, ...data.bookingConfig.fields }));
        }
        setRequireServiceArea(!!data.bookingConfig?.requireServiceArea);
        if (data.country) setTenantCountry(data.country);
      })
      .catch(() => {});
  }, [params.slug, formConfig]);

  function handleChange(e) {
    setProperty({ [e.target.name]: e.target.value });
    // Clear zone error when address changes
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
  // A form can mark the address as optional (propertyRequired === false); the
  // default flow and forms that keep it on still require address/city/zip.
  const addressRequired = formConfig ? formConfig.propertyRequired !== false : true;
  const addressValid = addressRequired ? (address.trim() && city.trim() && zip.trim()) : true;
  // Square footage is normally captured by the Step-1 pricing gate, so it is NOT
  // required here. The one exception: a form that turned the gate OFF
  // (requireSqft === false) on a size-priced catalog — then we must collect the
  // size here so the final price/deposit can be computed before checkout.
  const pricingMode  = catalog?.pricingConfig?.mode || "sqft";
  const gateDeferred = formConfig?.requireSqft === false && pricingMode !== "flat";
  const sqftRequired = shownFields.squareFootage && gateDeferred;
  const sqftValid = sqftRequired ? String(squareFootage ?? "").trim() !== "" : true;
  const isValid = addressValid && allRequiredFilled && sqftValid;

  async function handleContinue() {
    if (!isValid) return;

    if (requireServiceArea) {
      setChecking(true);
      setZoneError(null);
      setGeocodeError(false);
      try {
        const fullAddress = [address.trim(), city.trim(), state.trim(), zip.trim()]
          .filter(Boolean).join(", ");
        const res = await fetch(`/api/tenant-public/${params.slug}/check-service-area`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: fullAddress, lat, lng }),
        });
        const data = await res.json();

        if (data.geocodeError) {
          setGeocodeError(true);
          setChecking(false);
          return;
        }

        if (!data.covered) {
          setZoneError(data.contact || {});
          setChecking(false);
          return;
        }

        // Store zone photographers so schedule step can filter
        setServiceZone(data.assignedPhotographers || [], data.zoneName || null);
      } catch {
        // Network error — fail open
      }
      setChecking(false);
    }

    router.push(nextStep("property"));
  }

  return (
    <>
      <StepProgress current={3} />
      <div className="max-w-6xl mx-auto px-6 py-10 animate-fade-up">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-10 items-start">
          <div>
            <div className="mb-8">
              <span style={{ display: "inline-block", fontSize: 11.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#A8843F", background: "#F7F0E2", padding: "5px 12px", borderRadius: 99, marginBottom: 14 }}>Step 3 · Property</span>
              <h1 style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-0.03em", color: "#181B20", lineHeight: 1.1 }} className="mb-2">Property details</h1>
              <p className="font-body text-gray-500">We&apos;ll use your address to calculate any travel fee and confirm availability.</p>
            </div>

            <div className="card space-y-5">
              <div>
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Street Address <span className="text-red-400">*</span>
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
                  }}
                  placeholder="123 Sunset Blvd"
                />
                <p className="text-xs text-gray-400 mt-1">Don&apos;t see your address? Just type it in — you can fill the city, state &amp; ZIP below.</p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Apt / Unit <span className="text-gray-400 font-normal">(opt.)</span>
                  </label>
                  <input name="unit" value={unit} onChange={handleChange}
                    placeholder="Apt 4B" className="input-field" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    City <span className="text-red-400">*</span>
                  </label>
                  <input name="city" value={city} onChange={handleChange}
                    placeholder="San Diego" className="input-field" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    {tenantCountry === "CA" ? "Province" : tenantCountry === "AU" ? "State/Territory" : "State"}
                  </label>
                  <input name="state" value={state} onChange={handleChange}
                    placeholder={tenantCountry === "CA" ? "ON" : tenantCountry === "GB" ? "" : "CA"}
                    maxLength={tenantCountry === "US" ? 2 : 50} className="input-field uppercase" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    {tenantCountry === "US" ? "ZIP" : "Postal Code"} <span className="text-red-400">*</span>
                  </label>
                  <input name="zip" value={zip} onChange={handleChange}
                    placeholder={tenantCountry === "CA" ? "M5V 3A5" : tenantCountry === "GB" ? "SW1A 1AA" : tenantCountry === "AU" ? "2000" : "92101"}
                    maxLength={tenantCountry === "US" ? 5 : 10} className="input-field" />
                </div>
              </div>
              {shownFields.propertyType && (
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">Property Type</label>
                  <select name="propertyType" value={propertyType} onChange={handleChange} className="input-field">
                    {PROPERTY_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
              )}
              {shownFields.squareFootage && (
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    {catalog?.pricingConfig?.unit === "sqm" ? "Square Meters" : "Square Footage"}{" "}
                    {sqftRequired && <span className="text-red-400">*</span>}
                    <span className="text-gray-400 font-normal ml-1">
                      (approximate, {getMeasurementUnitLabel(catalog?.pricingConfig)})
                    </span>
                  </label>
                  <input name="squareFootage" value={squareFootage} onChange={handleChange}
                    placeholder={catalog?.pricingConfig?.unit === "sqm" ? "220" : "2,400"} type="number" className="input-field" />
                </div>
              )}

              {/* Admin-configured custom fields */}
              {configFields.map((field) => (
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

              {shownFields.notes && (
                <div>
                  <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Notes for the Photographer <span className="text-gray-400 font-normal ml-1">(optional)</span>
                  </label>
                  <textarea name="notes" value={notes} onChange={handleChange} rows={3}
                    placeholder="Gate code, parking instructions, anything we should know..."
                    className="input-field resize-none" />
                </div>
              )}
            </div>

            {/* Map preview — appears once the address is geocoded */}
            {lat && lng && (
              <div className="mt-5 rounded-2xl overflow-hidden border border-gray-100 shadow-sm bg-white">
                <iframe
                  title="Property location"
                  width="100%"
                  height="240"
                  style={{ border: 0, display: "block" }}
                  loading="lazy"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.008}%2C${lat - 0.005}%2C${lng + 0.008}%2C${lat + 0.005}&layer=mapnik&marker=${lat}%2C${lng}`}
                />
                <div className="flex items-center gap-2 px-4 py-3 border-t border-gray-100">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#A8843F" strokeWidth="2" className="flex-shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a2 2 0 01-2.828 0l-4.243-4.243a8 8 0 1111.314 0z" />
                    <circle cx="12" cy="11" r="2.5" />
                  </svg>
                  <p className="text-sm font-medium text-[#181B20] truncate">
                    {address}{city ? `, ${city}` : ""}{state ? `, ${state}` : ""}
                  </p>
                </div>
              </div>
            )}

            {/* Geocode error */}
            {geocodeError && (
              <div className="mt-4 bg-amber-50 border border-amber-200 rounded-lg p-4">
                <p className="text-sm font-medium text-amber-800">Address not recognized</p>
                <p className="text-xs text-amber-700 mt-1">
                  Please double-check the address and try again.
                </p>
              </div>
            )}

            {/* Service area block */}
            {zoneError && (
              <div className="mt-4 bg-red-50 border border-red-200 rounded-lg p-5">
                <p className="text-base font-semibold text-red-700 mb-1">Outside our service area</p>
                <p className="text-sm text-red-600 mb-3">
                  Unfortunately, this address is outside the areas we currently serve. Please contact us to discuss your options.
                </p>
                {(zoneError.phone || zoneError.email) && (
                  <div className="flex flex-col gap-1">
                    {zoneError.phone && (
                      <a href={`tel:${zoneError.phone}`}
                        className="inline-flex items-center gap-2 text-sm font-medium text-red-700 hover:underline">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                        </svg>
                        {zoneError.phone}
                      </a>
                    )}
                    {zoneError.email && (
                      <a href={`mailto:${zoneError.email}`}
                        className="inline-flex items-center gap-2 text-sm font-medium text-red-700 hover:underline">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                        </svg>
                        {zoneError.email}
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-between mt-8">
              <button onClick={() => router.push(prevStep("property"))} className="btn-outline">← Back</button>
              <button
                onClick={handleContinue}
                disabled={!isValid || checking || !!zoneError}
                className="btn-primary px-12 flex items-center gap-2"
              >
                {checking && (
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                )}
                {checking ? "Checking…" : "Continue →"}
              </button>
            </div>
          </div>
          <div><PriceSummary catalog={catalog} showDeposit /></div>
        </div>
      </div>
    </>
  );
}
