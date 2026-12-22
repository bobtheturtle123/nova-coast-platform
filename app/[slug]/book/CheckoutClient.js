"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams } from "next/navigation";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { useBookingStore } from "@/store/bookingStore";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";
import StepProgress from "@/components/booking/StepProgress";
import {
  depositLabel, getItemPrice, getSqftTier, calculateTenantPrice, formatPrice, roundMoney,
} from "@/lib/catalogUtils";
import { bookingAnalytics } from "@/lib/bookingAnalytics";
import { getAppUrl } from "@/lib/appUrl";
import { formatFullAddress } from "@/lib/address";

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

// DIRECT-charge tenants have their PaymentIntent created ON their own connected
// account, so Stripe.js must be initialized with { stripeAccount } — otherwise
// the deferred PaymentElement renders against the platform and confirmPayment
// fails with "No such payment_intent". Cache one instance per connected account;
// legacy tenants keep the shared platform instance.
const connectedStripeCache = new Map();
function getStripeForAccount(accountId) {
  if (!accountId) return stripePromise;
  if (!connectedStripeCache.has(accountId)) {
    connectedStripeCache.set(
      accountId,
      loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, { stripeAccount: accountId })
    );
  }
  return connectedStripeCache.get(accountId);
}

// ─── Scoped styles for the single-page checkout ────────────────────────────────
const CO_CSS = `
.co-wrap { max-width: 1150px; margin: 0 auto; padding: 14px 16px 36px; }
@media (min-width: 640px) { .co-wrap { padding: 18px 24px 44px; } }
.co-grid { display: grid; grid-template-columns: 1fr; gap: 14px; align-items: start; }
@media (min-width: 1024px) { .co-grid { grid-template-columns: 42fr 58fr; gap: 20px; } }
.co-card { background: #fff; border: 1px solid #ECEBE7; border-radius: 16px; padding: 16px; }
@media (min-width: 640px) { .co-card { padding: 18px; } }
.co-card + .co-card { margin-top: 12px; }
.co-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #9AA0A6; }
.co-cardtitle { font-size: 15px; font-weight: 700; color: #181B20; letter-spacing: -.01em; }
.co-field-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
@media (min-width: 560px) { .co-field-grid.two { grid-template-columns: 1fr 1fr; } }
@media (min-width: 720px) { .co-field-grid.three { grid-template-columns: 1.15fr 1.3fr 1fr; } }
.co-label { display:block; font-size: 13px; font-weight: 600; color: #374151; margin-bottom: 6px; }
.co-opt { color:#9AA0A6; font-weight: 400; }
.co-err { font-size: 12px; color:#DC2626; margin-top: 5px; }
.co-hint { font-size: 12px; color:#9AA0A6; margin-top: 5px; }
.co-divider { height: 1px; background: #F1EFEC; margin: 14px 0; }
.co-sumrow { display:flex; align-items:flex-start; justify-content:space-between; gap: 12px; }
.co-sumrow + .co-sumrow { margin-top: 12px; }
.co-ic { width: 30px; height: 30px; border-radius: 9px; background:#F6F5F2; display:flex; align-items:center; justify-content:center; flex-shrink:0; color:#6B7280; }
.co-editlink { font-size: 12px; font-weight: 600; color: var(--co-accent,#3486cf); cursor:pointer; background:none; border:none; padding:0; }
.co-editlink:hover { text-decoration: underline; }
.co-line { display:flex; justify-content:space-between; gap:12px; font-size: 13.5px; }
.co-line + .co-line { margin-top: 7px; }
.co-badge-pending { display:inline-block; font-size:11px; font-weight:700; letter-spacing:.02em; color:#9A6B11; background:#FFF4E0; border:1px solid #F5D89A; border-radius:999px; padding:2px 9px; }
.co-pending-note { font-size:11.5px; color:#9AA0A6; margin:5px 0 0; line-height:1.4; }
.co-promo-row { display:flex; align-items:center; gap:8px; }
.co-duebox { border-radius: 13px; padding: 14px 16px; background: color-mix(in srgb, var(--co-accent,#3486cf) 7%, #fff); border:1px solid color-mix(in srgb, var(--co-accent,#3486cf) 22%, #fff); }
.co-duebox .lab { font-size: 12px; font-weight: 700; letter-spacing:.05em; text-transform:uppercase; color: var(--co-accent,#3486cf); }
.co-duebox .amt { font-size: 28px; font-weight: 800; letter-spacing:-.02em; color:#181B20; line-height:1.1; margin-top:2px; }
.co-duebox .sub { font-size: 12px; color:#6B7280; margin-top:3px; }
.co-seg { display:flex; gap:8px; }
.co-segbtn { flex:1; padding:10px 12px; border:1px solid #E5E7EB; border-radius:11px; font-size:13px; font-weight:600; color:#6B7280; background:#fff; cursor:pointer; transition:all .12s; text-align:center; }
.co-segbtn.on { border-color: var(--co-accent,#3486cf); background: color-mix(in srgb, var(--co-accent,#3486cf) 6%, #fff); color: var(--co-accent,#3486cf); }
.co-check { display:flex; align-items:flex-start; gap:11px; cursor:pointer; }
.co-check input { margin-top:2px; width:16px; height:16px; flex-shrink:0; accent-color: var(--co-accent,#3486cf); }
.co-check span { font-size:13.5px; color:#4B5563; line-height:1.5; }
.co-consent-note { font-size:11.5px; color:#9AA0A6; margin:6px 0 0 27px; line-height:1.5; }
.co-paybtn { width:100%; padding:15px 20px; border:none; border-radius:13px; background: var(--co-accent,#3486cf); color:#fff; font-size:15px; font-weight:700; letter-spacing:-.01em; cursor:pointer; transition:filter .12s, opacity .12s; }
.co-paybtn:hover:not(:disabled) { filter:brightness(1.06); }
.co-paybtn:disabled { opacity:.55; cursor:not-allowed; }
.co-secure { font-size:11.5px; color:#9AA0A6; text-align:center; margin-top:11px; }
.co-mobsum { display:flex; align-items:center; justify-content:space-between; width:100%; background:none; border:none; cursor:pointer; padding:0; }
.co-mobsum .cv { font-size:12px; font-weight:600; color: var(--co-accent,#3486cf); }
.co-stickybox { position: static; }
@media (min-width: 1024px) { .co-stickybox { position: sticky; top: 20px; } }
.co-promo-input { width:100%; border:1px solid #E5E7EB; border-radius:10px; padding:10px 12px; font-size:13px; text-transform:uppercase; font-family: ui-monospace, monospace; letter-spacing:.04em; }
.co-sa-link { color: var(--co-accent,#3486cf); text-decoration:underline; text-underline-offset:2px; cursor:pointer; background:none; border:none; padding:0; font:inherit; }
`;

// ─── Phone number formatter ───────────────────────────────────────────────────
function formatPhone(raw) {
  const digits = (raw || "").replace(/\D/g, "");
  if (digits.length < 4)  return digits;
  if (digits.length < 7)  return `(${digits.slice(0,3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6,10)}`;
}

// ─── Friendly 12-hour time (e.g. "14:30" → "2:30 PM") ──────────────────────────
function formatTime12(t) {
  if (!t) return "";
  const [hStr, mStr] = String(t).split(":");
  let h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return String(t);
  const m = mStr || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  if (h > 12) h -= 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}

// Small inline icons for the order summary.
function Icon({ name }) {
  const common = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" };
  if (name === "home")   return <svg {...common}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /></svg>;
  if (name === "clock")  return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
  if (name === "cam")    return <svg {...common}><path d="M3 8h4l2-2h6l2 2h4v11H3z" /><circle cx="12" cy="13" r="3.2" /></svg>;
  return null;
}

// ─── Final actions: agreements + SMS consent + submit (shared by pay & no-pay) ──
function FinalActions({
  accent, catalog, params, businessName,
  agreementEnabled, agreementAccepted, setAgreementAccepted,
  agreedToTerms, setAgreedToTerms, setShowAgreement, setShowLegal,
  smsConsent, setSmsConsent,
  fieldErrors, setFieldErrors,
  submitting, disabled, onSubmit, submitLabel, submitError, locked,
}) {
  return (
    <div>
      {/* Required agreements */}
      {catalog?.bookingConfig?.terms && (
        <div style={{ marginBottom: 12 }}>
          <label className="co-check">
            <input type="checkbox" checked={agreedToTerms} disabled={locked}
              onChange={(e) => { setAgreedToTerms(e.target.checked); if (e.target.checked) setFieldErrors((er) => { const n = { ...er }; delete n.terms; return n; }); }} />
            <span>
              I agree to the{" "}
              <button type="button" onClick={() => setShowLegal("terms")} className="co-sa-link">Terms of Service</button>
              {" "}and{" "}
              <button type="button" onClick={() => setShowLegal("privacy")} className="co-sa-link">Privacy Policy</button>.
            </span>
          </label>
          {fieldErrors.terms && <p className="co-err" style={{ marginLeft: 27 }}>{fieldErrors.terms}</p>}
        </div>
      )}
      {agreementEnabled && (
        <div style={{ marginBottom: 12 }}>
          <label className="co-check">
            <input type="checkbox" checked={agreementAccepted} disabled={locked}
              onChange={(e) => { setAgreementAccepted(e.target.checked); if (e.target.checked) setFieldErrors((er) => { const n = { ...er }; delete n.contract; return n; }); }} />
            <span>
              I have read and agree to the{" "}
              <button type="button" onClick={() => setShowAgreement(true)} className="co-sa-link">Service Agreement</button>.
            </span>
          </label>
          {fieldErrors.contract && <p className="co-err" style={{ marginLeft: 27 }}>{fieldErrors.contract}</p>}
        </div>
      )}

      {/* Optional SMS consent — distinct from required agreements, unchecked by default */}
      <div style={{ marginBottom: 16 }}>
        <label className="co-check">
          <input type="checkbox" checked={smsConsent} disabled={locked}
            onChange={(e) => { setSmsConsent(e.target.checked); if (e.target.checked) setFieldErrors((er) => { const n = { ...er }; delete n.smsPhone; return n; }); }} />
          <span>
            Text me booking updates, appointment reminders and delivery notifications from {businessName}. <span className="co-opt">(Optional)</span>
          </span>
        </label>
        <p className="co-consent-note">
          Message frequency varies. Message &amp; data rates may apply. Reply STOP to opt out or HELP for help.
        </p>
        {fieldErrors.smsPhone && <p className="co-err" style={{ marginLeft: 27 }}>{fieldErrors.smsPhone}</p>}
      </div>

      {submitError && (
        <div style={{ background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: 11, padding: 12, marginBottom: 12 }}>
          <p style={{ fontSize: 13, color: "#B91C1C", margin: 0 }}>{submitError}</p>
        </div>
      )}

      <button type="button" className="co-paybtn" style={{ "--co-accent": accent }} disabled={submitting || disabled} onClick={onSubmit}>
        {submitting
          ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 15, height: 15, border: "2px solid rgba(255,255,255,.35)", borderTopColor: "#fff", borderRadius: "50%", display: "inline-block", animation: "spin 0.7s linear infinite" }} />
              Processing…
            </span>
          : submitLabel}
      </button>
    </div>
  );
}

// ─── Payment panel (inside Stripe <Elements> — deferred intent) ────────────────
// Renders the PaymentElement immediately, keeps its amount in sync, and on submit
// validates → creates the pending-payment booking + intent → confirms. No booking
// or charge happens until the customer presses the button.
function PaymentPanel({
  accent, chargeCents, createBooking, onSuccess, onProcessing, onFailed,
  validate, requireAgreements, requireSmsPhone, finalActionsProps, submitLabel, slug,
  billingEmail, billingPhone, billingName,
}) {
  const stripe   = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState(null);

  // Keep the deferred PaymentElement amount aligned with the live order.
  useEffect(() => {
    if (!elements) return;
    try { elements.update({ amount: Math.max(50, chargeCents) }); } catch { /* noop */ }
  }, [elements, chargeCents]);

  async function handleSubmit() {
    if (!stripe || !elements || submitting) return;
    setErr(null);
    if (!validate() || !requireAgreements() || !requireSmsPhone()) return;
    setSubmitting(true);
    try {
      // 1 — validate the payment details collected in the PaymentElement.
      const { error: submitErr } = await elements.submit();
      if (submitErr) { setErr(submitErr.message); setSubmitting(false); return; }

      // 2 — create (or reuse) the pending-payment booking + PaymentIntent.
      const created = await createBooking();
      if (created?.blocked) { setSubmitting(false); return; }
      if (created?.error)   { setErr(created.error); setSubmitting(false); return; }
      if (created?.free || !created?.clientSecret) { onSuccess(created?.bookingId, null, created?.free); return; }

      // Reconcile the Element amount to the server-authoritative charge.
      if (created.amountDue && created.amountDue !== chargeCents) {
        try { elements.update({ amount: Math.max(50, created.amountDue) }); } catch { /* noop */ }
      }

      // 3 — confirm the payment. redirect:"if_required" keeps card payments on
      // this page; redirect-based / wallet methods return to the confirmation
      // page which finalizes via verify-payment.
      const { error: payErr, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret: created.clientSecret,
        confirmParams: {
          return_url: `${getAppUrl()}/${slug}/book/confirmation?bookingId=${created.bookingId}`,
          // Email/phone are collected once in Contact Details and suppressed in
          // the PaymentElement (fields.billingDetails: "never"), so supply them
          // here for the receipt + billing record instead of asking twice.
          // Stripe requires that any field set to "never" is ALWAYS passed at
          // confirm time — so send every key explicitly (empty string when the
          // optional phone wasn't entered); omitting it throws a confirm error.
          payment_method_data: {
            billing_details: {
              name:  billingName  || "",
              email: billingEmail || "",
              phone: billingPhone || "",
            },
          },
        },
        redirect: "if_required",
      });
      if (payErr) {
        // Booking stays pending_payment; the customer can correct & retry without re-entering everything.
        setErr(payErr.message);
        setSubmitting(false);
        onFailed?.();
        return;
      }
      if (paymentIntent?.status === "succeeded") {
        onSuccess(created.bookingId, paymentIntent.id, false);
      } else if (paymentIntent?.status === "processing") {
        onProcessing?.(created.bookingId);
      } else {
        setErr("We couldn't confirm your payment. Please try again.");
        setSubmitting(false);
      }
    } catch (e) {
      setErr(e?.message || "Something went wrong. Please try again.");
      setSubmitting(false);
      onFailed?.();
    }
  }

  return (
    <>
      <div style={{ marginBottom: 14 }}>
        <PaymentElement options={{
          layout: { type: "tabs" },
          wallets: { applePay: "auto", googlePay: "auto" },
          // Don't collect email/phone again (already in Contact Details) and
          // don't surface the Link "save my info" enrollment prompt. Card
          // number / expiry / CVC and country / ZIP keep Stripe's default
          // inline rows; required billing fields are preserved.
          fields: { billingDetails: { email: "never", phone: "never" } },
          defaultValues: { billingDetails: { name: billingName || "" } },
        }} />
      </div>
      <FinalActions {...finalActionsProps} accent={accent} submitting={submitting} locked={submitting}
        submitLabel={submitLabel} onSubmit={handleSubmit} submitError={err} disabled={!stripe} />
      <p className="co-secure">Secured by Stripe · Card details are never stored on our servers.</p>
    </>
  );
}

// ─── Checkout (Stage 4) — single-page Review & Pay ─────────────────────────────
export default function CheckoutClient() {
  const params  = useParams();
  const router  = useBookingNav();
  const preview = useBookingPreview();
  const isPreview = !!preview?.enabled;
  const store   = useBookingStore();

  const {
    pricing, packageIds, serviceIds, addonIds, retainerIds, itemOptions,
    address, unit, city, state, zip, lat, lng, squareFootage, propertyType, notes, apn,
    preferredDate, preferredTime, preferredTimeSpecific, twilightTime, travelFee,
    clientName, clientEmail, clientPhone, customFields,
    photographerId, promoCode, promoId, discount, tenantId, tenantName,
    setClientInfo, setBookingResult, setTravelFee, setPricing, setPromo, clearPromo,
    formConfig, formSlug, prevStep, stepHref, bookingSteps,
  } = store;

  const [catalog,      setCatalog]      = useState(null);
  const [loading,      setLoading]      = useState(true);
  const [paymentsDisabled, setPaymentsDisabled] = useState(false);
  const [lookupState,  setLookupState]  = useState(null);
  const [partner,      setPartner]      = useState(null);
  const [fieldErrors,  setFieldErrors]  = useState({});
  const [payFull,      setPayFull]      = useState(false);
  const [tip,          setTip]          = useState(0);
  const [customTip,    setCustomTip]    = useState("");
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [smsConsent,    setSmsConsent]    = useState(false);
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [showAgreement,     setShowAgreement]     = useState(false);
  const [showLegal,         setShowLegal]         = useState(null); // null | "terms" | "privacy"
  const [promoInput,  setPromoInput]  = useState(promoCode || "");
  const [promoOpen,   setPromoOpen]   = useState(!!promoCode);
  const [promoMsg,    setPromoMsg]    = useState(promoCode ? { text: discount > 0 ? `Code applied — ${formatPrice(discount)} off` : "Code applied", ok: true } : null);
  const [promoLoading, setPromoLoading] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [noPaySubmitting, setNoPaySubmitting] = useState(false);
  const [noPayError, setNoPayError] = useState(null);

  // A created booking + intent is cached so a failed payment retries on the SAME
  // booking (no duplicate records / double charges). It is invalidated only when
  // the amount actually due now changes.
  const createdRef     = useRef(null); // { bookingId, clientSecret, amountDue, free }
  const createLockRef  = useRef(false);
  const beginFiredRef  = useRef(false);

  const accent = catalog?.bookingConfig?.storefront?.accent || "#3486cf";
  const fullAddress = formatFullAddress({ address, unit, city, state, zip });
  const businessName = catalog?.businessName || tenantName || "our team";

  // ─── Config-driven payment mode ─────────────────────────────────────────────
  const depositConfig = catalog?.bookingConfig?.deposit;
  const formPayMode   = formConfig?.payment?.mode || null;
  const noDeposit     = formPayMode === "full" || (!formPayMode && depositConfig?.type === "none");
  const noUpfront     = formPayMode === "none" || (!formPayMode && depositConfig?.type === "later");
  const effectivePayFull = formPayMode === "full" ? true : noUpfront ? false : (payFull || noDeposit);

  const tipsEnabled = catalog?.bookingConfig?.tipsEnabled === true;

  const formAgMode       = formConfig?.agreement?.mode || null;
  const agreementEnabled = formAgMode === "none" ? false
    : formAgMode === "custom" ? true
    : !!catalog?.bookingConfig?.serviceAgreement?.enabled;
  const agreementText    = formAgMode === "custom"
    ? (formConfig?.agreement?.text || "")
    : (catalog?.bookingConfig?.serviceAgreement?.text || "");

  // ─── Money (integer-cents correct) ──────────────────────────────────────────
  const promoTotal     = pricing?.finalTotal ?? pricing?.subtotal ?? 0;
  const partnerTotal   = Math.max(0, (pricing?.subtotal ?? 0) - (partner?.discount || 0));
  const effectiveTotal = partner?.discount ? Math.min(promoTotal, partnerTotal) : promoTotal;
  const formDepositPct = formPayMode === "deposit" ? (Number(formConfig?.payment?.depositPercent) || 50) : null;
  // Percentage deposits are taken on the DISCOUNTED eligible total, not the raw
  // subtotal (pricing.deposit was computed pre-promo). This mirrors the server:
  // a 50% deposit on a $350 post-promo total is $175, not $300. Fixed deposits
  // are capped at the amount actually owed.
  const deposit = noUpfront ? 0
    : formDepositPct != null ? Math.min(roundMoney((effectiveTotal * formDepositPct) / 100), effectiveTotal)
    : depositConfig?.type === "fixed" ? Math.min(Number(depositConfig.value) || 0, effectiveTotal)
    : Math.min(roundMoney((effectiveTotal * (depositConfig?.value ?? 50)) / 100), effectiveTotal);
  const effBalance   = Math.max(0, effectiveTotal - deposit);
  const effTip       = tipsEnabled ? tip : 0;
  const chargeAmount = roundMoney((effectivePayFull ? effectiveTotal : deposit) + effTip);
  const chargeCents  = Math.round(chargeAmount * 100);
  const paymentRequired = chargeCents >= 50; // Stripe minimum — below this, nothing is collected now

  const tier = getSqftTier(Number(squareFootage) || 0, catalog?.pricingConfig);
  const lineOpt   = (item) => item.quantityOptions?.length ? (itemOptions?.[item.id] ?? 0) : undefined;
  const linePrice = (item) => getItemPrice(item, tier, lineOpt(item));
  const lineLabel = (item) => item.quantityOptions?.length ? item.quantityOptions[itemOptions?.[item.id] ?? 0]?.label : "";
  const depLabel  = depositLabel(depositConfig);

  const timeStr = preferredTimeSpecific || (preferredTime && preferredTime.includes(":") ? formatTime12(preferredTime) : "");
  const scheduleLabel = preferredDate
    ? `${new Date(preferredDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}${timeStr ? ` · ${timeStr}` : ""}${twilightTime ? ` (twilight ${formatTime12(twilightTime)})` : ""}`
    : null;

  const hasScheduleStage = bookingSteps().includes("schedule");
  const autoConfirm = catalog?.bookingConfig?.availability?.mode === "real" && !catalog?.bookingConfig?.requireScheduleApproval;
  const pendingApproval = hasScheduleStage && !autoConfirm;

  // ─── Load catalog + travel fee, recompute final pricing on mount ────────────
  useEffect(() => {
    let active = true;
    async function loadAndPrice() {
      try {
        const catalogRes = isPreview
          ? preview.catalog
          : await fetch(`/api/tenant-public/${params.slug}/catalog${formSlug ? `?form=${encodeURIComponent(formSlug)}` : ""}`).then((r) => r.json());
        const travelRes = isPreview
          ? { travelFee: 0 }
          : address && zip
            ? await fetch(`/api/${params.slug}/travel-fee`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ address: fullAddress, lat, lng }),
              }).then((r) => r.json()).catch(() => ({ travelFee: 0 }))
            : { travelFee: 0 };
        if (!active) return;
        setCatalog(catalogRes);
        const fee = travelRes?.travelFee ?? 0;
        setTravelFee(fee);
        const p = calculateTenantPrice(packageIds, serviceIds, addonIds, fee, catalogRes, Number(squareFootage) || 0, itemOptions);
        if (discount > 0) setPricing({ ...p, discount, finalTotal: Math.max(0, p.subtotal - discount) });
        else setPricing(p);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadAndPrice();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPreview, preview?.catalog]);

  // begin_checkout once pricing is ready.
  useEffect(() => {
    if (!beginFiredRef.current && pricing && !loading && !isPreview) {
      beginFiredRef.current = true;
      bookingAnalytics.beginCheckout({
        tenantId, value: effectiveTotal, deposit,
        packages: packageIds?.length || 0, services: serviceIds?.length || 0, addons: addonIds?.length || 0,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricing, loading]);

  // Invalidate a cached booking/intent whenever the amount due now changes, so
  // the next submit creates a fresh intent matching the current order.
  useEffect(() => {
    if (createdRef.current && createdRef.current.amountDue !== chargeCents) {
      createdRef.current = null;
    }
  }, [chargeCents]);

  // ─── Agent lookup + partner rate on email blur ──────────────────────────────
  const handleEmailBlur = useCallback(async () => {
    const email = (clientEmail || "").trim();
    if (!email.includes("@")) return;
    if (isPreview) return;

    fetch(`/api/${params.slug}/partner-discount`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, subtotal: pricing?.subtotal || 0 }),
    }).then((r) => r.json()).then((d) => setPartner(d.partner || null)).catch(() => setPartner(null));

    try {
      const res  = await fetch(`/api/${params.slug}/agents/lookup?email=${encodeURIComponent(email)}`);
      const data = await res.json();
      if (data.agent) {
        setLookupState("found");
        setClientInfo({ clientName: data.agent.name || clientName, clientPhone: data.agent.phone || clientPhone });
      } else setLookupState("new");
    } catch { setLookupState("new"); }
  }, [clientEmail, clientName, clientPhone, params.slug, setClientInfo, pricing?.subtotal, isPreview]);

  async function applyPromo() {
    if (!promoInput.trim()) return;
    if (isPreview) { setPromoMsg({ text: "Promo codes are validated at checkout — disabled in preview.", ok: true }); return; }
    setPromoLoading(true); setPromoMsg(null);
    try {
      const items = [
        ...pkgItems.map((p) => ({ type: "package", id: p.id, amount: linePrice(p) })),
        ...svcItems.map((s) => ({ type: "service", id: s.id, amount: linePrice(s) })),
        ...adnItems.map((a) => ({ type: "addon",   id: a.id, amount: linePrice(a) })),
      ];
      const res = await fetch(`/api/${params.slug}/promo/validate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: promoInput.trim(), subtotal: pricing?.subtotal || 0, items }),
      });
      const data = await res.json();
      if (data.valid) {
        setPromo(data.code, data.promoId, data.discount);
        setPromoMsg({ text: data.message, ok: true });
        if (pricing) setPricing({ ...pricing, discount: data.discount, finalTotal: data.finalTotal });
      } else {
        clearPromo();
        setPromoMsg({ text: data.message || "Invalid code", ok: false });
      }
    } catch { setPromoMsg({ text: "Error checking code", ok: false }); }
    setPromoLoading(false);
  }

  // Remove an applied promo (works even when it was auto-applied via a promo
  // link). Clears it from the checkout session, restores the undiscounted total
  // and lets the customer enter a different code. The server recomputes pricing
  // on submit, so nothing here can under/over-charge. Promo usage counts are
  // only incremented server-side once a booking is actually created, so an
  // abandoned or removed code never consumes a use.
  function removePromo() {
    clearPromo();
    setPromoInput("");
    setPromoOpen(false);
    setPromoMsg(null);
    if (pricing) setPricing({ ...pricing, discount: 0, finalTotal: pricing.subtotal });
  }

  function validate() {
    const errs = {};
    if (!clientName.trim())                  errs.clientName  = "Name is required";
    if (!clientEmail.includes("@"))          errs.clientEmail = "Valid email is required";
    const phoneDigits = clientPhone.replace(/\D/g, "").length;
    if (phoneDigits > 0 && phoneDigits < 10) errs.clientPhone = "Enter a valid 10-digit phone number";
    setFieldErrors((e) => ({ ...e, clientName: errs.clientName, clientEmail: errs.clientEmail, clientPhone: errs.clientPhone }));
    return !errs.clientName && !errs.clientEmail && !errs.clientPhone;
  }

  function requireAgreements() {
    const hasTerms = !!catalog?.bookingConfig?.terms;
    let ok = true;
    if (hasTerms && !agreedToTerms) { setFieldErrors((e) => ({ ...e, terms: "You must agree to the Terms of Service to continue." })); ok = false; }
    if (agreementEnabled && !agreementAccepted) { setFieldErrors((e) => ({ ...e, contract: "Please read and agree to the Service Agreement to continue." })); ok = false; }
    return ok;
  }

  // SMS consent never blocks booking; it only requires a valid phone IF opted in.
  function requireSmsPhone() {
    if (!smsConsent) return true;
    const phoneDigits = (clientPhone || "").replace(/\D/g, "").length;
    if (phoneDigits < 10) { setFieldErrors((e) => ({ ...e, smsPhone: "Add a valid mobile number to receive text updates (or uncheck the box)." })); return false; }
    return true;
  }

  // Create (or reuse) the pending-payment booking + intent. Never called in preview.
  async function createBooking() {
    if (createdRef.current) return createdRef.current;
    if (createLockRef.current) return { error: null };
    createLockRef.current = true;
    try {
      const hasAgreement = agreementEnabled;
      const res = await fetch(`/api/${params.slug}/bookings/create`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packageIds, packageId: packageIds?.[0] ?? null, serviceIds, addonIds, retainerIds, itemOptions,
          formSlug: formSlug || null,
          address, unit, city, state, zip, squareFootage, propertyType, notes, apn,
          preferredDate, preferredTime, preferredTimeSpecific, twilightTime,
          clientName, clientEmail, clientPhone,
          travelFee, pricing,
          payFull: effectivePayFull,
          tipAmount: effTip,
          smsConsent,
          customFields: customFields || {},
          photographerId: photographerId || null,
          promoCode: promoCode || null, promoId: promoId || null, discount: discount || 0,
          agreementAccepted: hasAgreement ? agreementAccepted : false,
          agreementUserAgent: (hasAgreement && agreementAccepted && typeof navigator !== "undefined") ? navigator.userAgent : null,
        }),
      });
      const data = await res.json();
      if (data.code === "TENANT_PAYMENT_SETUP_INCOMPLETE") {
        setPaymentsDisabled(true);
        return { blocked: true };
      }
      if (!res.ok) { bookingAnalytics.paymentFailed({ tenantId, stage: "init", value: effectiveTotal }); return { error: data.error || "Failed to create booking" }; }
      const out = { bookingId: data.bookingId, clientSecret: data.clientSecret || null, amountDue: data.amountDue ?? chargeCents, free: !!data.free };
      createdRef.current = out;
      return out;
    } catch (err) {
      bookingAnalytics.paymentFailed({ tenantId, stage: "init", value: effectiveTotal });
      return { error: err?.message || "Failed to create booking" };
    } finally {
      createLockRef.current = false;
    }
  }

  async function finishBooking(bookingId, paymentIntentId, free) {
    let paidInFull = effectivePayFull;
    if (paymentIntentId && !free) {
      try {
        const res = await fetch("/api/bookings/verify-payment", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookingId, paymentIntentId, slug: params?.slug }),
        });
        if (res.ok) paidInFull = (await res.json()).paidInFull ?? effectivePayFull;
      } catch { /* webhook will reconcile */ }
    }
    setBookingResult(bookingId, free ? effectivePayFull : paidInFull);
    bookingAnalytics.bookingCompleted({
      tenantId, bookingId, transaction_id: bookingId,
      value: paidInFull ? effectiveTotal : chargeAmount, paidInFull, free: !!free,
    });
    router.push(`/${params.slug}/book/confirmation?bookingId=${bookingId}`);
  }

  // No-payment path (deposit "later" / form mode "none" / free-after-promo).
  async function handleNoPaySubmit() {
    setNoPayError(null);
    if (isPreview) { router.push(`/${params.slug}/book/confirmation`); return; }
    if (!validate() || !requireAgreements() || !requireSmsPhone()) return;
    if (noPaySubmitting) return;
    setNoPaySubmitting(true);
    const created = await createBooking();
    if (created?.blocked) { setNoPaySubmitting(false); return; }
    if (created?.error)   { setNoPayError(created.error); setNoPaySubmitting(false); return; }
    await finishBooking(created.bookingId, null, true);
  }

  // Readable line items from catalog
  const pkgItems = (packageIds || []).map((id) => catalog?.packages?.find((p) => p.id === id)).filter(Boolean);
  const svcItems = (serviceIds || []).map((id) => catalog?.services?.find((s) => s.id === id)).filter(Boolean);
  const adnItems = (addonIds   || []).map((id) => catalog?.addons?.find((a) => a.id === id)).filter(Boolean);
  const retItems = (retainerIds || []).map((id) => catalog?.retainers?.find((r) => r.id === id)).filter(Boolean);

  // ─── Dynamic submit label (reflects actual charge + approval) ───────────────
  const bookWord    = hasScheduleStage ? "Book Shoot"     : "Place Order";
  const requestWord = hasScheduleStage ? "Request Shoot"  : "Submit Order";
  const payLabel = paymentRequired
    ? `Pay ${formatPrice(chargeAmount)} & ${autoConfirm ? bookWord : requestWord}`
    : (autoConfirm
        ? (hasScheduleStage ? "Confirm Booking" : "Place Order")
        : (hasScheduleStage ? "Submit Booking Request" : "Submit Order"));

  const heading = paymentRequired ? "Review & Pay" : "Review & Confirm";

  const dueSub = noUpfront ? "No payment is collected now"
    : effectivePayFull ? "Paid in full today"
    : (deposit > 0 && deposit < effectiveTotal) ? depLabel
    : "Due at booking";

  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <div style={{ width: 20, height: 20, border: `2px solid ${accent}40`, borderTopColor: accent, borderRadius: "50%", animation: "spin .7s linear infinite" }} />
      </div>
    );
  }

  // ── Summary values ──────────────────────────────────────────────────────────
  const shownPromo    = pricing?.discount || 0;
  const partnerDisc   = partner?.discount || 0;
  const usePartner    = partnerDisc > shownPromo;
  const shownDiscount = usePartner ? partnerDisc : shownPromo;
  const servicesSub   = Math.max(0, (pricing?.subtotal ?? 0) - (pricing?.travelFee ?? 0));

  const finalActionsProps = {
    catalog, params, businessName,
    agreementEnabled, agreementAccepted, setAgreementAccepted,
    agreedToTerms, setAgreedToTerms, setShowAgreement, setShowLegal,
    smsConsent, setSmsConsent, fieldErrors, setFieldErrors,
  };

  return (
    <>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } } ${CO_CSS}`}</style>

      {/* Terms of Service / Privacy Policy modal — opens in-page like the
          Service Agreement below it, instead of a new browser tab. */}
      {showLegal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowLegal(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
              <p className="font-semibold text-[#0F172A]">{showLegal === "privacy" ? "Privacy Policy" : "Terms of Service"}</p>
              <button type="button" onClick={() => setShowLegal(null)} className="text-gray-400 hover:text-gray-600 text-xl leading-none" aria-label="Close">×</button>
            </div>
            <div className="overflow-y-auto px-5 py-4 text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">
              {(showLegal === "privacy" ? catalog?.bookingConfig?.privacy : catalog?.bookingConfig?.terms)
                || (showLegal === "privacy"
                      ? "No privacy policy has been published yet."
                      : "No terms of service have been published yet.")}
            </div>
            <div className="px-5 py-4 border-t border-gray-200 flex justify-end gap-3">
              <button type="button" onClick={() => setShowLegal(null)} className="btn-outline">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Service Agreement modal */}
      {showAgreement && agreementEnabled && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowAgreement(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
              <p className="font-semibold text-[#0F172A]">Service Agreement</p>
              <button type="button" onClick={() => setShowAgreement(false)} className="text-gray-400 hover:text-gray-600 text-xl leading-none" aria-label="Close">×</button>
            </div>
            <div className="overflow-y-auto px-5 py-4 text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">{agreementText}</div>
            <div className="px-5 py-4 border-t border-gray-200 flex justify-end gap-3">
              <button type="button" onClick={() => setShowAgreement(false)} className="btn-outline">Close</button>
              <button type="button"
                onClick={() => { setAgreementAccepted(true); setFieldErrors((err) => { const n = { ...err }; delete n.contract; return n; }); setShowAgreement(false); }}
                className="btn-primary">I Agree</button>
            </div>
          </div>
        </div>
      )}

      <StepProgress current="checkout" />
      <div className="co-wrap animate-fade-up" style={{ "--co-accent": accent }}>
        <div style={{ marginBottom: 14 }}>
          <h1 style={{ fontWeight: 800, letterSpacing: "-0.03em", color: "#181B20", lineHeight: 1.1 }} className="text-[24px] sm:text-[28px]">{heading}</h1>
        </div>

        <div className="co-grid">
          {/* ── Contact + payment / confirm → right column (58%) ── */}
          <div style={{ order: 2 }} className="lg:[order:2]">
            {/* Contact Details */}
            <div className="co-card">
              <div className="flex items-center justify-between" style={{ marginBottom: 12 }}>
                <p className="co-cardtitle">Contact Details</p>
                {lookupState === "found" && (
                  <span className="text-xs px-2 py-0.5 bg-green-50 text-green-700 border border-green-200 rounded-xl font-medium">Welcome back!</span>
                )}
              </div>
              <div className="co-field-grid three">
                <div>
                  <label className="co-label">Full name <span style={{ color: "#DC2626" }}>*</span></label>
                  <input type="text" autoComplete="name" value={clientName}
                    onChange={(e) => setClientInfo({ clientName: e.target.value })} placeholder="Jane Smith"
                    className={`input-field ${fieldErrors.clientName ? "border-red-300" : ""}`} />
                  {fieldErrors.clientName && <p className="co-err">{fieldErrors.clientName}</p>}
                </div>
                <div>
                  <label className="co-label">Email <span style={{ color: "#DC2626" }}>*</span></label>
                  <input type="email" inputMode="email" autoComplete="email" value={clientEmail}
                    onChange={(e) => { setClientInfo({ clientEmail: e.target.value }); setLookupState(null); }}
                    onBlur={handleEmailBlur} placeholder="jane@example.com"
                    className={`input-field ${fieldErrors.clientEmail ? "border-red-300" : ""}`} />
                  {fieldErrors.clientEmail && <p className="co-err">{fieldErrors.clientEmail}</p>}
                  {lookupState === "new" && <p className="co-hint">First time? We&apos;ll save your info for next time.</p>}
                </div>
                <div>
                  <label className="co-label">Phone <span className="co-opt">(optional)</span></label>
                  <input type="tel" inputMode="tel" autoComplete="tel" value={clientPhone}
                    onChange={(e) => setClientInfo({ clientPhone: formatPhone(e.target.value) })} placeholder="(619) 555-0100"
                    className={`input-field ${fieldErrors.clientPhone ? "border-red-300" : ""}`} />
                  {fieldErrors.clientPhone && <p className="co-err">{fieldErrors.clientPhone}</p>}
                </div>
              </div>
            </div>

            {/* Payment / Confirm */}
            {paymentsDisabled ? (
              <div className="co-card">
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                  <p className="text-sm font-semibold text-amber-800">Online payment unavailable</p>
                  <p className="text-xs text-amber-700 mt-1">This studio is temporarily unable to accept online payments. Please contact the studio directly to complete your booking.</p>
                </div>
              </div>
            ) : (
              <div className="co-card">
                <p className="co-cardtitle" style={{ marginBottom: 12 }}>{paymentRequired ? "Payment" : "Confirm & Submit"}</p>

                {/* Pay-in-full toggle */}
                {paymentRequired && !formPayMode && !noDeposit && deposit > 0 && deposit < effectiveTotal && (
                  <div style={{ marginBottom: 16 }}>
                    <p className="co-eyebrow" style={{ marginBottom: 8 }}>Payment option</p>
                    <div className="co-seg">
                      <button type="button" className={`co-segbtn ${!payFull ? "on" : ""}`} onClick={() => setPayFull(false)}>{depLabel} · {formatPrice(deposit)}</button>
                      <button type="button" className={`co-segbtn ${payFull ? "on" : ""}`} onClick={() => setPayFull(true)}>Pay in full · {formatPrice(effectiveTotal)}</button>
                    </div>
                  </div>
                )}

                {/* Tip */}
                {tipsEnabled && paymentRequired && (
                  <div style={{ marginBottom: 16 }}>
                    <p className="co-eyebrow" style={{ marginBottom: 8 }}>Add a tip <span className="co-opt">(optional)</span></p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      {[0, 25, 50, 100].map((amt) => (
                        <button key={amt} type="button" onClick={() => { setTip(amt); setCustomTip(""); }}
                          className={`co-segbtn ${tip === amt && customTip === "" ? "on" : ""}`} style={{ flex: "0 0 auto", minWidth: 58 }}>
                          {amt === 0 ? "None" : `$${amt}`}
                        </button>
                      ))}
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ color: "#9AA0A6", fontSize: 13 }}>$</span>
                        <input type="number" min="1" placeholder="Custom" value={customTip}
                          onChange={(e) => { setCustomTip(e.target.value); setTip(Number(e.target.value) || 0); }}
                          className="input-field" style={{ padding: "8px 10px", width: 84, fontSize: 13 }} />
                      </div>
                    </div>
                  </div>
                )}

                {/* Stripe deferred payment element (or simulated in preview) OR confirm block */}
                {paymentRequired ? (
                  isPreview ? (
                    <>
                      <div style={{ border: "1px dashed #D5D3CE", borderRadius: 12, padding: 18, marginBottom: 16, background: "#FAFAF8" }}>
                        <p style={{ fontSize: 12.5, fontWeight: 600, color: "#6B7280", margin: 0 }}>Payment fields (preview)</p>
                        <p style={{ fontSize: 12, color: "#9AA0A6", margin: "4px 0 0" }}>Card, Apple&nbsp;Pay, Google&nbsp;Pay and Link appear here on the live form. No charge happens in preview.</p>
                      </div>
                      <FinalActions {...finalActionsProps} accent={accent} submitting={false} locked={false}
                        submitLabel={payLabel} submitError={null} disabled={false}
                        onSubmit={() => router.push(`/${params.slug}/book/confirmation`)} />
                    </>
                  ) : (
                    <Elements stripe={getStripeForAccount(
                      catalog?.payments?.architecture === "direct"
                        ? (catalog?.payments?.stripeAccountId || null)
                        : null
                    )} options={{
                      mode: "payment",
                      amount: Math.max(50, chargeCents),
                      currency: "usd",
                      // Compact spacing keeps the payment section short without
                      // touching Stripe's iframe internals.
                      appearance: {
                        theme: "stripe",
                        variables: {
                          colorPrimary: accent, fontFamily: "DM Sans, sans-serif",
                          borderRadius: "10px", colorBackground: "#ffffff",
                          spacingUnit: "3px", fontSizeBase: "14px",
                          gridRowSpacing: "10px", gridColumnSpacing: "10px",
                        },
                      },
                    }}>
                      <PaymentPanel
                        accent={accent} chargeCents={chargeCents} slug={params.slug}
                        createBooking={createBooking}
                        billingEmail={clientEmail} billingPhone={clientPhone} billingName={clientName}
                        validate={validate} requireAgreements={requireAgreements} requireSmsPhone={requireSmsPhone}
                        submitLabel={payLabel} finalActionsProps={finalActionsProps}
                        onSuccess={(bid, piId, free) => finishBooking(bid, piId, free)}
                        onProcessing={(bid) => { setBookingResult(bid, false); router.push(`/${params.slug}/book/confirmation?bookingId=${bid}&processing=1`); }}
                        onFailed={() => bookingAnalytics.paymentFailed({ tenantId, stage: "stripe", value: chargeAmount })}
                      />
                    </Elements>
                  )
                ) : (
                  <FinalActions {...finalActionsProps} accent={accent} submitting={noPaySubmitting} locked={noPaySubmitting}
                    submitLabel={payLabel} submitError={noPayError} disabled={false} onSubmit={handleNoPaySubmit} />
                )}
              </div>
            )}

            <button onClick={() => router.push(prevStep("checkout"))} className="btn-outline" style={{ marginTop: 16 }}>← Back</button>
          </div>

          {/* ── Order summary → left column (42%) ── */}
          <div style={{ order: 1 }} className="lg:[order:1]">
            <div className="co-card co-stickybox">
              {/* Header — on mobile this toggles the detail sections */}
              <button type="button" className="co-mobsum lg:pointer-events-none" onClick={() => setDetailsOpen((o) => !o)}>
                <p className="co-cardtitle">Your Shoot</p>
                <span className="cv lg:hidden">{detailsOpen ? "Hide details ▲" : "View details ▼"}</span>
              </button>

              <div className={`${detailsOpen ? "block" : "hidden"} lg:block`} style={{ marginTop: 12 }}>
                {/* Property */}
                {fullAddress && (
                  <>
                    <div className="co-sumrow">
                      <div style={{ display: "flex", gap: 11, flex: 1, minWidth: 0 }}>
                        <span className="co-ic"><Icon name="home" /></span>
                        <div style={{ minWidth: 0 }}>
                          <p className="co-eyebrow">Property</p>
                          <p style={{ fontSize: 13.5, fontWeight: 600, color: "#181B20", margin: "3px 0 0" }}>{fullAddress}</p>
                          <p style={{ fontSize: 12, color: "#9AA0A6", margin: "2px 0 0", textTransform: "capitalize" }}>
                            {propertyType || "Residential"}
                            {squareFootage ? (() => {
                              const pMode = catalog?.pricingConfig?.mode || "sqft";
                              const valLabel = pMode === "photos" ? "photos" : pMode === "custom" ? (catalog?.pricingConfig?.customGateLabel || "value").toLowerCase() : (catalog?.pricingConfig?.unit === "sqm" ? "m²" : "sq ft");
                              return ` · ${Number(squareFootage).toLocaleString()} ${valLabel}`;
                            })() : ""}
                          </p>
                        </div>
                      </div>
                      <button className="co-editlink" onClick={() => router.push(stepHref("property"))}>Edit</button>
                    </div>
                    <div className="co-divider" />
                  </>
                )}

                {/* Schedule */}
                {hasScheduleStage && scheduleLabel && (
                  <>
                    <div className="co-sumrow">
                      <div style={{ display: "flex", gap: 11, flex: 1, minWidth: 0 }}>
                        <span className="co-ic"><Icon name="clock" /></span>
                        <div style={{ minWidth: 0 }}>
                          <p className="co-eyebrow">Schedule</p>
                          <p style={{ fontSize: 13.5, fontWeight: 600, color: "#181B20", margin: "3px 0 0" }}>{scheduleLabel}</p>
                          {pendingApproval && (
                            <>
                              <span className="co-badge-pending" style={{ marginTop: 6 }}>Pending approval</span>
                              <p className="co-pending-note">We&apos;ll email you to confirm your requested time.</p>
                            </>
                          )}
                        </div>
                      </div>
                      <button className="co-editlink" onClick={() => router.push(stepHref("schedule"))}>Edit</button>
                    </div>
                    <div className="co-divider" />
                  </>
                )}

                {/* Services */}
                <div className="co-sumrow">
                  <div style={{ display: "flex", gap: 11, flex: 1, minWidth: 0 }}>
                    <span className="co-ic"><Icon name="cam" /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p className="co-eyebrow">Services</p>
                      <div style={{ marginTop: 6 }}>
                        {pkgItems.map((pkg) => (
                          <div key={pkg.id} className="co-line"><span style={{ color: "#181B20", fontWeight: 600 }}>{pkg.name}{lineLabel(pkg) ? ` · ${lineLabel(pkg)}` : ""}</span><span style={{ color: accent, fontWeight: 700 }}>{formatPrice(linePrice(pkg))}</span></div>
                        ))}
                        {svcItems.map((s) => (
                          <div key={s.id} className="co-line"><span style={{ color: "#374151" }}>{s.name}{lineLabel(s) ? ` · ${lineLabel(s)}` : ""}</span><span style={{ color: accent }}>{formatPrice(linePrice(s))}</span></div>
                        ))}
                        {adnItems.map((a) => (
                          <div key={a.id} className="co-line" style={{ color: "#6B7280" }}><span>+ {a.name}{lineLabel(a) ? ` · ${lineLabel(a)}` : ""}</span><span>{formatPrice(linePrice(a))}</span></div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <button className="co-editlink" onClick={() => router.push(stepHref("services"))}>Edit</button>
                </div>

                {/* Ongoing plans */}
                {retItems.length > 0 && (
                  <>
                    <div className="co-divider" />
                    <p className="co-eyebrow" style={{ marginBottom: 6 }}>Ongoing Plans</p>
                    {retItems.map((r) => {
                      const per = r.interval === "year" ? "yr" : r.interval === "quarter" ? "qtr" : "mo";
                      return (
                        <div key={r.id} className="co-line"><span style={{ color: "#181B20" }}>{r.name}</span>{Number(r.price) > 0 && <span style={{ color: "#6B7280" }}>{formatPrice(Number(r.price))}/{per}</span>}</div>
                      );
                    })}
                    <p style={{ fontSize: 11.5, color: "#9AA0A6", marginTop: 6 }}>Invoiced separately — not included in the total.</p>
                  </>
                )}

                <div className="co-divider" />

                {/* Pricing breakdown */}
                <div>
                  <div className="co-line"><span style={{ color: "#6B7280" }}>Subtotal</span><span style={{ color: "#374151" }}>{formatPrice(servicesSub)}</span></div>
                  {pricing?.travelFee > 0 && <div className="co-line" style={{ marginTop: 7 }}><span style={{ color: "#6B7280" }}>Travel fee</span><span style={{ color: "#374151" }}>{formatPrice(pricing.travelFee)}</span></div>}
                  {shownDiscount > 0 && (
                    <div className="co-line" style={{ marginTop: 7, color: "#16A34A" }}>
                      <span>{usePartner ? `${partner.label} (${partner.percent}% off)` : (promoCode || "Promo")}</span>
                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        −{formatPrice(shownDiscount)}
                        {!usePartner && promoCode && (
                          <button type="button" className="co-editlink" style={{ color: "#9AA0A6" }} onClick={removePromo}>Remove</button>
                        )}
                      </span>
                    </div>
                  )}
                  {effTip > 0 && <div className="co-line" style={{ marginTop: 7 }}><span style={{ color: "#6B7280" }}>Tip</span><span style={{ color: "#374151" }}>{formatPrice(effTip)}</span></div>}
                  <div className="co-line" style={{ marginTop: 10, fontWeight: 700, fontSize: 14.5 }}><span style={{ color: "#181B20" }}>Order total</span><span style={{ color: "#181B20" }}>{formatPrice(effectiveTotal)}</span></div>
                  {!effectivePayFull && !noUpfront && deposit > 0 && effBalance > 0 && (
                    <div className="co-line" style={{ marginTop: 7, color: "#9AA0A6" }}><span>Balance due at delivery</span><span>{formatPrice(effBalance)}</span></div>
                  )}
                </div>

                {/* Promo (compact) — hidden once a code is applied; the applied
                     code + Remove live on the discount line in the breakdown. */}
                {!(promoCode && shownPromo > 0 && !usePartner) && (
                  <div style={{ marginTop: 12 }}>
                    {!promoOpen ? (
                      <button type="button" className="co-editlink" onClick={() => setPromoOpen(true)}>+ Add promo code</button>
                    ) : (
                      <>
                        <div className="co-promo-row">
                          <input type="text" value={promoInput} className="co-promo-input" autoFocus
                            onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); if (promoMsg) { setPromoMsg(null); clearPromo(); } }}
                            placeholder="Promo code" onKeyDown={(e) => e.key === "Enter" && applyPromo()} />
                          <button type="button" onClick={applyPromo} disabled={promoLoading || !promoInput.trim()} className="btn-outline" style={{ fontSize: 13, padding: "0 14px", whiteSpace: "nowrap" }}>
                            {promoLoading ? "…" : "Apply"}
                          </button>
                        </div>
                        {promoMsg && <p style={{ fontSize: 12, marginTop: 6, color: promoMsg.ok ? "#16A34A" : "#DC2626" }}>{promoMsg.text}</p>}
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Due today — always visible (even when mobile details are collapsed) */}
              <div className="co-duebox" style={{ "--co-accent": accent, marginTop: 12 }}>
                <p className="lab">Due today</p>
                <p className="amt">{formatPrice(noUpfront ? 0 : chargeAmount)}</p>
                <p className="sub">{dueSub}{!noUpfront && !effectivePayFull && deposit > 0 && effBalance > 0 ? ` · ${formatPrice(effBalance)} due at delivery` : ""}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
