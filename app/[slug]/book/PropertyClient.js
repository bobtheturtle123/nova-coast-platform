"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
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

// Stage 1 of 4 — Property. The opening screen of the booking flow: address +
// square footage captured together, no account required. Rendered by the entry
// server component with the tenant catalog + optional booking form as props, so
// it is the component that initializes the booking store for the whole flow.
export default function PropertyClient({ slug, tenantId, tenantName, catalog, form = null }) {
  const router = useRouter();
  const {
    address, unit, city, state, zip, squareFootage, propertyType, notes,
    lat, lng,
    setProperty, customFields, setCustomFields, setServiceZone,
    setTenant, setForm, nextStep,
  } = useBookingStore();

  const [configFields,       setConfigFields]       = useState([]);
  const [fieldValues,        setFieldValues]        = useState(customFields || {});
  const [requireServiceArea, setRequireServiceArea] = useState(false);
  const [checking,           setChecking]           = useState(false);
  const [tenantCountry,      setTenantCountry]      = useState(catalog?.country || "US");
  const [zoneError,          setZoneError]          = useState(null);
  const [geocodeError,       setGeocodeError]       = useState(false);
  const [shownFields,        setShownFields]        = useState({ propertyType: true, squareFootage: true, notes: true });

  // Initialize the store for the whole flow + configure fields from the catalog.
  useEffect(() => {
    setTenant(slug, tenantId, tenantName);
    setForm(form?.slug || null, form || null);
    bookingAnalytics.bookingStarted({ tenantId, form: form?.slug || null });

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

  // Square footage is captured HERE now (stage 1). It's required for size-priced
  // catalogs unless the form explicitly turns the sqft gate off (requireSqft ===
  // false), in which case Services shows "From $…" prices and we confirm later.
  const pricingMode  = catalog?.pricingConfig?.mode || "sqft";
  const needsSize    = pricingMode !== "flat";
  const sqftRequired = shownFields.squareFootage && needsSize && form?.requireSqft !== false;
  const sqftValid    = sqftRequired ? String(squareFootage ?? "").trim() !== "" : true;
  const isValid      = addressValid && allRequiredFilled && sqftValid;

  const sizeLabel = catalog?.pricingConfig?.unit === "sqm" ? "Square Meters" : "Square Footage";

  async function handleContinue() {
    if (!isValid) return;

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

  return (
    <>
      <StepProgress current="property" />
      <div className="max-w-2xl mx-auto px-6 py-10 animate-fade-up">
        <div className="mb-8">
          <span style={{ display: "inline-block", fontSize: 11.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#A8843F", background: "#F7F0E2", padding: "5px 12px", borderRadius: 99, marginBottom: 14 }}>Step 1 · Property</span>
          <h1 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "#181B20", lineHeight: 1.08 }} className="mb-2">Let&apos;s book your shoot.</h1>
          <p className="font-body text-gray-500">Tell us where the property is{needsSize ? " and roughly how big it is" : ""} — no account needed.</p>
        </div>

        <div className="card space-y-5">
          <div>
            <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
              Street Address {addressRequired && <span className="text-red-400">*</span>}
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
              <input name="unit" value={unit} onChange={handleChange} placeholder="Apt 4B" className="input-field" />
            </div>
            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                City {addressRequired && <span className="text-red-400">*</span>}
              </label>
              <input name="city" value={city} onChange={handleChange} placeholder="San Diego" className="input-field" />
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
                {tenantCountry === "US" ? "ZIP" : "Postal Code"} {addressRequired && <span className="text-red-400">*</span>}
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

          {shownFields.squareFootage && needsSize && (
            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                {sizeLabel}{" "}
                {sqftRequired && <span className="text-red-400">*</span>}
                <span className="text-gray-400 font-normal ml-1">
                  (approximate, {getMeasurementUnitLabel(catalog?.pricingConfig)})
                </span>
              </label>
              <input name="squareFootage" value={squareFootage} onChange={handleChange}
                placeholder={catalog?.pricingConfig?.unit === "sqm" ? "220" : "2,400"} type="number" className="input-field" />
              <p className="text-xs text-gray-400 mt-1">We use this to show exact pricing on the next step.</p>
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

        {/* Map preview */}
        {lat && lng && (
          <div className="mt-5 rounded-2xl overflow-hidden border border-gray-100 shadow-sm bg-white">
            <iframe
              title="Property location" width="100%" height="240"
              style={{ border: 0, display: "block" }} loading="lazy"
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

        <div className="flex justify-end mt-8">
          <button
            onClick={handleContinue}
            disabled={!isValid || checking || !!zoneError}
            className="btn-primary px-12 flex items-center gap-2"
          >
            {checking && <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
            {checking ? "Checking…" : "View Services →"}
          </button>
        </div>
      </div>
    </>
  );
}
