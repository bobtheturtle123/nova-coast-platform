"use client";

import { useState, useEffect } from "react";
import { useBookingStore } from "@/store/bookingStore";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";
import StepProgress from "@/components/booking/StepProgress";
import PlacesAutocomplete from "@/components/PlacesAutocomplete";
import { getMeasurementUnitLabel } from "@/lib/catalogUtils";
import { bookingAnalytics } from "@/lib/bookingAnalytics";
import { formatFullAddress } from "@/lib/address";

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
    setProperty, setServiceZone,
    setTenant, setForm, nextStep,
  } = useBookingStore();

  // §5 — the form's APN toggle actually controls an optional parcel field here.
  // Enabled → show it; disabled → it isn't rendered or collected at all.
  const showApn = !!catalog?.bookingConfig?.enableApn;

  const [requireServiceArea, setRequireServiceArea] = useState(false);
  const [checking,           setChecking]           = useState(false);
  const [tenantCountry,      setTenantCountry]      = useState(catalog?.country || "US");
  const [zoneError,          setZoneError]          = useState(null);
  const [geocodeError,       setGeocodeError]       = useState(false);
  // Step 1 stays minimal by default: address + square footage only. Property
  // type and photographer notes are OFF unless a tenant opts in via
  // bookingConfig.fields ({ propertyType: true, notes: true }). Custom intake
  // questions are collected later, in the Schedule step, so leads aren't
  // overwhelmed before they reach the Services screen.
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
  const isValid      = addressValid && sqftValid;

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
        const fullAddress = formatFullAddress({ address, city, state, zip });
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
      <div className="bkf-main animate-fade-up">
        <div className="bkf-head">
          <h1 className="bkf-h1">Let&apos;s book your shoot.</h1>
          <p className="bkf-sub">Enter your property details to see services and pricing.</p>
        </div>

        <div className="bkf-card">
          {/* Address — single autocomplete first, details reveal after a pick */}
          <div>
            <label className="bkf-label">
              Property address {addressRequired && <span className="bkf-req">*</span>}
            </label>
            <div className="bkf-field">
              <svg className="bkf-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
              <PlacesAutocomplete
                className="bkf-input bkf-input--pin"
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
            </div>
            {!detailsOpen && (
              <button type="button" onClick={revealDetails} className="bkf-manual">
                Enter address manually
              </button>
            )}
          </div>

          {/* Square footage — the ONLY other field shown up front, and only when
              enabled. Size-priced catalogs need it to price; others use it for
              shoot prep. Everything else (unit/suite, city/state/zip, optional
              fields) is held back until an address is in play. */}
          {showSqft && (
            <div className="bkf-group">
              <label className="bkf-label">
                {sizeLabel} {sqftRequired && <span className="bkf-req">*</span>}
              </label>
              <div className="bkf-field">
                <input
                  name="squareFootage"
                  value={squareFootage}
                  onChange={handleChange}
                  placeholder={sizePlaceholder}
                  type="number"
                  inputMode="numeric"
                  className="bkf-input bkf-input--suffix"
                />
                <span className="bkf-suffix">{unitLabel}</span>
              </div>
              <p className="bkf-help">
                {needsSize
                  ? "We use the interior size to calculate your price."
                  : "Interior size — helps your photographer prepare for the shoot."}
              </p>
            </div>
          )}

          {/* Revealed, pre-filled, editable address detail fields. The unit/suite
              field (the existing `unit` field, §6) lives here too, so the opening
              screen stays to just the address + square footage and the unit only
              appears once an address has been entered. */}
          {detailsOpen && (
            <>
              <div className="bkf-group animate-fade-up">
                <label className="bkf-label">
                  Unit or suite <span className="bkf-opt">(optional)</span>
                </label>
                <input
                  name="unit"
                  value={unit}
                  onChange={handleChange}
                  placeholder="Apt, unit or suite"
                  className="bkf-input"
                />
              </div>
              <div className="bkf-group bkf-row">
                <div>
                  <label className="bkf-label">
                    City {addressRequired && <span className="bkf-req">*</span>}
                  </label>
                  <input name="city" value={city} onChange={handleChange} placeholder="San Diego" className="bkf-input" />
                </div>
                <div className="bkf-row">
                  <div>
                    <label className="bkf-label">{stateLabel}</label>
                    <input name="state" value={state} onChange={handleChange}
                      placeholder={tenantCountry === "CA" ? "ON" : tenantCountry === "GB" ? "" : "CA"}
                      maxLength={tenantCountry === "US" ? 2 : 50} className="bkf-input bkf-upper" />
                  </div>
                  <div>
                    <label className="bkf-label">
                      {zipLabel} {addressRequired && <span className="bkf-req">*</span>}
                    </label>
                    <input name="zip" value={zip} onChange={handleChange}
                      placeholder={tenantCountry === "CA" ? "M5V 3A5" : tenantCountry === "GB" ? "SW1A 1AA" : tenantCountry === "AU" ? "2000" : "92101"}
                      maxLength={tenantCountry === "US" ? 5 : 10} className="bkf-input" />
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Optional, config-driven fields — only once an address is in play */}
          {detailsOpen && shownFields.propertyType && (
            <div className="bkf-group">
              <label className="bkf-label">Property type</label>
              <select name="propertyType" value={propertyType} onChange={handleChange} className="bkf-input">
                {PROPERTY_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
          )}

          {detailsOpen && showApn && (
            <div className="bkf-group">
              <label className="bkf-label">
                APN / Land Parcel number <span className="bkf-opt">(optional)</span>
              </label>
              <input name="apn" value={apn || ""} onChange={handleChange}
                placeholder="Assessor's Parcel Number"
                className="bkf-input" />
              <p className="bkf-help">Helpful for land &amp; lot listings — leave blank if you don&apos;t have it.</p>
            </div>
          )}

          {detailsOpen && shownFields.notes && (
            <div className="bkf-group">
              <label className="bkf-label">
                Notes for the photographer <span className="bkf-opt">(optional)</span>
              </label>
              <textarea name="notes" value={notes} onChange={handleChange} rows={3}
                placeholder="Gate code, parking instructions, anything we should know..."
                className="bkf-input" style={{ height: "auto", minHeight: 84, padding: "12px 14px", resize: "none" }} />
            </div>
          )}

          {geocodeError && (
            <div className="bkf-alert bkf-alert--warn">
              <p className="text-sm font-semibold text-amber-800">Address not recognized</p>
              <p className="text-xs text-amber-700 mt-1">Please double-check the address and try again.</p>
            </div>
          )}

          {zoneError && (
            <div className="bkf-alert bkf-alert--err">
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

          <button
            onClick={handleContinue}
            disabled={!isValid || checking || !!zoneError}
            className="bkf-btn"
            aria-busy={checking ? "true" : undefined}
          >
            {checking && <span className="bkf-btn-spin animate-spin" />}
            {checking ? "Checking…" : "View Services & Pricing →"}
          </button>
        </div>

        <p className="bkf-trust">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2l8 4v5c0 5-3.5 8.5-8 11-4.5-2.5-8-6-8-11V6z" />
            <path d="M9 12l2 2 4-4" />
          </svg>
          No account required. No payment until checkout.
        </p>
      </div>
    </>
  );
}
