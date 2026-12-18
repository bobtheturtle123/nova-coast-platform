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

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

// ─── Stripe payment form ──────────────────────────────────────────────────────
function PaymentForm({ payLabel, onSuccess, onError }) {
  const stripe   = useStripe();
  const elements = useElements();
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setLoading(true);
    setError(null);

    const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${getAppUrl()}` },
      redirect: "if_required",
    });

    if (stripeError) {
      setError(stripeError.message);
      setLoading(false);
      onError?.(stripeError);
      return;
    }
    if (paymentIntent?.status === "succeeded") onSuccess(paymentIntent.id);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="card">
        <PaymentElement options={{ layout: "tabs", wallets: { applePay: "auto", googlePay: "auto" } }} />
      </div>
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}
      <button type="submit" disabled={!stripe || loading} className="btn-book-primary">
        {loading
          ? <span className="flex items-center justify-center gap-2">
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              Processing…
            </span>
          : payLabel}
      </button>
      <p className="text-xs text-gray-400 text-center">
        Secured by Stripe · Your card details are never stored on our servers.
      </p>
    </form>
  );
}

// ─── Phone number formatter ───────────────────────────────────────────────────
function formatPhone(raw) {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4)  return digits;
  if (digits.length < 7)  return `(${digits.slice(0,3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6,10)}`;
}

// ─── Checkout (Stage 4) — merges the former Review + Payment steps ─────────────
export default function CheckoutClient() {
  const params = useParams();
  const router = useBookingNav();
  const preview = useBookingPreview();
  const isPreview = !!preview?.enabled;
  const store  = useBookingStore();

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
  const [clientSecret, setClientSecret] = useState(null);
  const [bookingId,    setBookingId]    = useState(null);
  const [initLoading,  setInitLoading]  = useState(false);
  const [initError,    setInitError]    = useState(null);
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
  const [promoInput,  setPromoInput]  = useState(promoCode || "");
  const [promoOpen,   setPromoOpen]   = useState(!!promoCode);
  const [promoMsg,    setPromoMsg]    = useState(promoCode ? { text: discount > 0 ? `Code applied — ${formatPrice(discount)} off` : "Code applied", ok: true } : null);
  const [promoLoading, setPromoLoading] = useState(false);
  const initLoadingRef = useRef(false);
  const beginFiredRef  = useRef(false);

  const fullAddress = [address, unit, city, state, zip].filter(Boolean).join(", ");

  // Business name that signs SMS / appears on consent (never "KyoriaOS").
  const businessName = catalog?.businessName || tenantName || "our team";

  // ─── Config-driven payment mode ─────────────────────────────────────────────
  const depositConfig = catalog?.bookingConfig?.deposit;
  const formPayMode   = formConfig?.payment?.mode || null;
  const noDeposit     = formPayMode === "full" || (!formPayMode && depositConfig?.type === "none");
  const noUpfront     = formPayMode === "none";
  const effectivePayFull = formPayMode === "full" ? true : noUpfront ? false : (payFull || noDeposit);

  // Tipping is tenant-configurable and OFF by default — a studio opts in from
  // Settings → Booking. Only ever offered before delivery (at checkout).
  const tipsEnabled = catalog?.bookingConfig?.tipsEnabled === true;

  // Service agreement: form may supply its own, suppress it, or inherit tenant's.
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
  const deposit      = noUpfront ? 0
    : formDepositPct != null ? Math.min(roundMoney((effectiveTotal * formDepositPct) / 100), effectiveTotal)
    : Math.min(pricing?.deposit ?? 0, effectiveTotal);
  const effBalance   = Math.max(0, effectiveTotal - deposit);
  const effTip       = tipsEnabled ? tip : 0;
  const chargeAmount = roundMoney((effectivePayFull ? effectiveTotal : deposit) + effTip);

  const tier = getSqftTier(Number(squareFootage) || 0, catalog?.pricingConfig);
  const lineOpt   = (item) => item.quantityOptions?.length ? (itemOptions?.[item.id] ?? 0) : undefined;
  const linePrice = (item) => getItemPrice(item, tier, lineOpt(item));
  const lineLabel = (item) => item.quantityOptions?.length ? item.quantityOptions[itemOptions?.[item.id] ?? 0]?.label : "";
  const depLabel  = depositLabel(depositConfig);

  const scheduleLabel = preferredDate
    ? `${new Date(preferredDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}${preferredTimeSpecific ? ` at ${preferredTimeSpecific}` : preferredTime ? ` · ${preferredTime}` : ""}${twilightTime ? ` (twilight ${twilightTime})` : ""}`
    : null;

  // Does the flow include a Schedule stage? (A form can disable it.)
  const hasScheduleStage = bookingSteps().includes("schedule");

  // ─── Load catalog + travel fee, recompute final pricing on mount ────────────
  useEffect(() => {
    let active = true;
    async function loadAndPrice() {
      try {
        // Preview: use the editor-supplied catalog and no travel-fee network call.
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
        // Preserve an already-applied promo discount.
        if (discount > 0) {
          setPricing({ ...p, discount, finalTotal: Math.max(0, p.subtotal - discount) });
        } else {
          setPricing(p);
        }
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
        tenantId,
        value: effectiveTotal,
        deposit,
        packages: packageIds?.length || 0,
        services: serviceIds?.length || 0,
        addons: addonIds?.length || 0,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricing, loading]);

  // ─── Agent lookup + partner rate on email blur ──────────────────────────────
  const handleEmailBlur = useCallback(async () => {
    const email = (clientEmail || "").trim();
    if (!email.includes("@")) return;
    if (isPreview) return; // no CRM / agent lookups in preview (§8)

    fetch(`/api/${params.slug}/partner-discount`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, subtotal: pricing?.subtotal || 0 }),
    })
      .then((r) => r.json())
      .then((d) => setPartner(d.partner || null))
      .catch(() => setPartner(null));

    try {
      const res  = await fetch(`/api/${params.slug}/agents/lookup?email=${encodeURIComponent(email)}`);
      const data = await res.json();
      if (data.agent) {
        setLookupState("found");
        setClientInfo({
          clientName:  data.agent.name  || clientName,
          clientPhone: data.agent.phone || clientPhone,
        });
      } else {
        setLookupState("new");
      }
    } catch {
      setLookupState("new");
    }
  }, [clientEmail, clientName, clientPhone, params.slug, setClientInfo, pricing?.subtotal, isPreview]);

  async function applyPromo() {
    if (!promoInput.trim()) return;
    if (isPreview) { setPromoMsg({ text: "Promo codes are validated at checkout — disabled in preview.", ok: true }); return; }
    setPromoLoading(true); setPromoMsg(null);
    try {
      // Priced cart items let the server scope a product-restricted code to the
      // matching package/service/add-on (and reject it when that item isn't here).
      const items = [
        ...pkgItems.map((p) => ({ type: "package", id: p.id, amount: linePrice(p) })),
        ...svcItems.map((s) => ({ type: "service", id: s.id, amount: linePrice(s) })),
        ...adnItems.map((a) => ({ type: "addon",   id: a.id, amount: linePrice(a) })),
      ];
      const res = await fetch(`/api/${params.slug}/promo/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
    } catch {
      setPromoMsg({ text: "Error checking code", ok: false });
    }
    setPromoLoading(false);
  }

  function validate() {
    const errs = {};
    if (!clientName.trim())                  errs.clientName  = "Name is required";
    if (!clientEmail.includes("@"))          errs.clientEmail = "Valid email is required";
    const phoneDigits = clientPhone.replace(/\D/g, "").length;
    if (phoneDigits > 0 && phoneDigits < 10) errs.clientPhone = "Enter a valid 10-digit phone number";
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function initPayment() {
    // Preview mode: NEVER create a booking, payment intent, invoice, workspace or
    // notification. Surface a harmless notice and walk to the confirmation preview
    // so the editor can see the final screen (§8).
    if (isPreview) {
      setInitError(null);
      router.push(`/${params.slug}/book/confirmation`);
      return;
    }
    const hasTerms     = !!catalog?.bookingConfig?.terms;
    const hasAgreement = agreementEnabled;
    const valid = validate();
    if (hasTerms && !agreedToTerms) {
      setFieldErrors((e) => ({ ...e, terms: "You must agree to the Terms of Service to continue." }));
    }
    if (hasAgreement && !agreementAccepted) {
      setFieldErrors((e) => ({ ...e, contract: "Please read and agree to the Service Agreement to continue." }));
    }
    if (!valid || (hasTerms && !agreedToTerms) || (hasAgreement && !agreementAccepted) || clientSecret || initLoadingRef.current) return;
    initLoadingRef.current = true;
    setInitLoading(true);
    setInitError(null);
    try {
      const res = await fetch(`/api/${params.slug}/bookings/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
          agreementUserAgent: (hasAgreement && agreementAccepted && typeof navigator !== "undefined")
            ? navigator.userAgent : null,
        }),
      });
      const data = await res.json();
      if (data.code === "TENANT_PAYMENT_SETUP_INCOMPLETE") {
        setPaymentsDisabled(true);
        setInitError(data.error);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Failed to create booking");
      setBookingId(data.bookingId);
      // Free / sub-minimum bookings skip Stripe entirely.
      if (data.free || !data.clientSecret) {
        setBookingResult(data.bookingId, effectivePayFull);
        bookingAnalytics.bookingCompleted({
          tenantId, bookingId: data.bookingId, transaction_id: data.bookingId,
          value: effectiveTotal, paidInFull: effectivePayFull, free: true,
        });
        router.push(`/${params.slug}/book/confirmation?bookingId=${data.bookingId}`);
        return;
      }
      setClientSecret(data.clientSecret);
    } catch (err) {
      setInitError(err.message);
      bookingAnalytics.paymentFailed({ tenantId, stage: "init", value: effectiveTotal });
    } finally {
      initLoadingRef.current = false;
      setInitLoading(false);
    }
  }

  async function handleSuccess(paymentIntentId) {
    let paidInFull = effectivePayFull;
    try {
      const res = await fetch("/api/bookings/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId, paymentIntentId }),
      });
      if (res.ok) {
        const data = await res.json();
        paidInFull = data.paidInFull ?? effectivePayFull;
      }
    } catch { /* webhook will still catch up */ }
    setBookingResult(bookingId, paidInFull);
    bookingAnalytics.bookingCompleted({
      tenantId, bookingId, transaction_id: bookingId,
      value: paidInFull ? effectiveTotal : chargeAmount, paidInFull,
    });
    router.push(`/${params.slug}/book/confirmation?bookingId=${bookingId}`);
  }

  // Readable line items from catalog
  const pkgItems = (packageIds || []).map((id) => catalog?.packages?.find((p) => p.id === id)).filter(Boolean);
  const svcItems = (serviceIds || []).map((id) => catalog?.services?.find((s) => s.id === id)).filter(Boolean);
  const adnItems = (addonIds   || []).map((id) => catalog?.addons?.find((a) => a.id === id)).filter(Boolean);
  const retItems = (retainerIds || []).map((id) => catalog?.retainers?.find((r) => r.id === id)).filter(Boolean);

  // Payment label — action-specific.
  const payLabel = chargeAmount < 0.5
    ? "Confirm Booking →"
    : effectivePayFull
      ? `Pay ${formatPrice(chargeAmount)} in Full →`
      : `Pay ${formatPrice(chargeAmount)} Deposit →`;

  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <>
      {/* Service Agreement modal */}
      {showAgreement && agreementEnabled && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowAgreement(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
              <p className="font-semibold text-[#0F172A]">Service Agreement</p>
              <button type="button" onClick={() => setShowAgreement(false)}
                className="text-gray-400 hover:text-gray-600 text-xl leading-none" aria-label="Close">×</button>
            </div>
            <div className="overflow-y-auto px-5 py-4 text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">
              {agreementText}
            </div>
            <div className="px-5 py-4 border-t border-gray-200 flex justify-end gap-3">
              <button type="button" onClick={() => setShowAgreement(false)} className="btn-outline">Close</button>
              <button type="button"
                onClick={() => {
                  setAgreementAccepted(true);
                  setFieldErrors((err) => { const n = { ...err }; delete n.contract; return n; });
                  setShowAgreement(false);
                }}
                className="btn-primary">I Agree</button>
            </div>
          </div>
        </div>
      )}

      <StepProgress current="checkout" />
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 animate-fade-up">
        <div className="mb-6 sm:mb-8">
          <h1 style={{ fontWeight: 800, letterSpacing: "-0.03em", color: "#181B20", lineHeight: 1.1 }} className="mb-2 text-[26px] sm:text-[30px]">Review &amp; confirm</h1>
          <p className="font-body text-gray-500">Confirm your details below — then {noUpfront ? "submit your request" : effectivePayFull ? "pay to lock in your shoot" : "pay your deposit to reserve your shoot"}.</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 lg:gap-10 items-start">
          {/* ── Left: contact + payment ── (summary shows first on mobile) */}
          <div className="space-y-6 order-2 lg:order-1">
            {/* Contact info */}
            <div className="card space-y-4">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-[#0F172A] text-sm uppercase tracking-wider">Your Information</p>
                {lookupState === "found" && (
                  <span className="text-xs px-2 py-0.5 bg-green-50 text-green-700 border border-green-200 rounded-xl font-medium">Welcome back!</span>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">Email <span className="text-red-400">*</span></label>
                <input type="email" inputMode="email" autoComplete="email" value={clientEmail}
                  onChange={(e) => { setClientInfo({ clientEmail: e.target.value }); setLookupState(null); }}
                  onBlur={handleEmailBlur} placeholder="jane@example.com"
                  className={`input-field ${fieldErrors.clientEmail ? "border-red-300" : ""}`} disabled={!!clientSecret} />
                {fieldErrors.clientEmail && <p className="text-xs text-red-500 mt-1">{fieldErrors.clientEmail}</p>}
                {lookupState === "new" && <p className="text-xs text-gray-400 mt-1">First time? We&apos;ll save your info for next time.</p>}
              </div>

              <div>
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">Full Name <span className="text-red-400">*</span></label>
                <input type="text" autoComplete="name" value={clientName}
                  onChange={(e) => setClientInfo({ clientName: e.target.value })} placeholder="Jane Smith"
                  className={`input-field ${fieldErrors.clientName ? "border-red-300" : ""}`} disabled={!!clientSecret} />
                {fieldErrors.clientName && <p className="text-xs text-red-500 mt-1">{fieldErrors.clientName}</p>}
              </div>

              <div>
                <label className="block text-sm font-medium text-[#0F172A] mb-1.5">Phone <span className="text-gray-400 font-normal">(optional)</span></label>
                <input type="tel" inputMode="tel" autoComplete="tel" value={clientPhone}
                  onChange={(e) => setClientInfo({ clientPhone: formatPhone(e.target.value) })} placeholder="(619) 555-0100"
                  className={`input-field ${fieldErrors.clientPhone ? "border-red-300" : ""}`} disabled={!!clientSecret} />
                {fieldErrors.clientPhone && <p className="text-xs text-red-500 mt-1">{fieldErrors.clientPhone}</p>}
              </div>

              {/* Optional SMS consent — unchecked by default, sender = tenant business name */}
              <div className="space-y-1">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input type="checkbox" checked={smsConsent}
                    onChange={(e) => setSmsConsent(e.target.checked)} disabled={!!clientSecret}
                    className="mt-0.5 flex-shrink-0 w-4 h-4 rounded border-gray-300 text-[#3486cf] focus:ring-navy" />
                  <span className="text-sm text-gray-600">
                    I agree to receive SMS text messages from {businessName} related to bookings, appointment reminders, and media delivery notifications. <span className="text-gray-400">(optional)</span>
                  </span>
                </label>
                <p className="text-xs text-gray-400 ml-7">
                  Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for assistance.
                </p>
              </div>
            </div>

            {!clientSecret && (
              <div className="card space-y-4">
                {/* Pay-in-full toggle — only when a deposit applies and no form fixes the mode */}
                {!formPayMode && !noDeposit && deposit > 0 && deposit < effectiveTotal && (
                  <div className="border border-gray-200 rounded-xl p-3 space-y-2">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Payment option</p>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setPayFull(false)}
                        className={`flex-1 py-2.5 px-3 border rounded-xl text-sm font-medium transition-colors ${!payFull ? "border-[#3486cf] bg-[#3486cf]/5 text-[#3486cf]" : "border-gray-200 text-gray-500 hover:border-gray-300"}`}>
                        {depLabel} — {formatPrice(deposit)}
                      </button>
                      <button type="button" onClick={() => setPayFull(true)}
                        className={`flex-1 py-2.5 px-3 border rounded-xl text-sm font-medium transition-colors ${payFull ? "border-[#3486cf] bg-[#3486cf]/5 text-[#3486cf]" : "border-gray-200 text-gray-500 hover:border-gray-300"}`}>
                        Pay in full — {formatPrice(effectiveTotal)}
                      </button>
                    </div>
                    {payFull && <p className="text-xs text-green-700">Paying in full means your media will be available for download immediately.</p>}
                  </div>
                )}

                {/* Tip — only when the tenant enables tipping and something is collected now */}
                {tipsEnabled && !noUpfront && (
                  <div className="border border-gray-200 rounded-xl p-3 space-y-2">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Add a tip <span className="font-normal text-gray-400">(optional)</span></p>
                    <div className="flex gap-2 flex-wrap">
                      {[0, 25, 50, 100].map((amt) => (
                        <button key={amt} type="button" onClick={() => { setTip(amt); setCustomTip(""); }}
                          className={`px-3 py-1.5 border rounded-xl text-sm transition-colors ${tip === amt && customTip === "" ? "border-[#3486cf] bg-[#3486cf]/5 text-[#3486cf] font-medium" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                          {amt === 0 ? "None" : `$${amt}`}
                        </button>
                      ))}
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm text-gray-400">$</span>
                        <input type="number" min="1" placeholder="Custom" value={customTip}
                          onChange={(e) => { setCustomTip(e.target.value); setTip(Number(e.target.value) || 0); }}
                          className="input-field py-1.5 w-20 text-sm" />
                      </div>
                    </div>
                  </div>
                )}

                {/* Terms */}
                {catalog?.bookingConfig?.terms && (
                  <div className="space-y-1">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input type="checkbox" checked={agreedToTerms}
                        onChange={(e) => { setAgreedToTerms(e.target.checked); if (e.target.checked) setFieldErrors((err) => { const n = { ...err }; delete n.terms; return n; }); }}
                        className="mt-0.5 flex-shrink-0 w-4 h-4 rounded border-gray-300 text-[#3486cf] focus:ring-navy" />
                      <span className="text-sm text-gray-600">
                        I agree to the{" "}
                        <a href={`/${params.slug}/terms`} target="_blank" rel="noopener noreferrer" className="text-[#3486cf] underline underline-offset-2 hover:opacity-70">Terms of Service</a>
                        {" "}and{" "}
                        <a href={`/${params.slug}/privacy`} target="_blank" rel="noopener noreferrer" className="text-[#3486cf] underline underline-offset-2 hover:opacity-70">Privacy Policy</a>.
                      </span>
                    </label>
                    {fieldErrors.terms && <p className="text-xs text-red-500 ml-7">{fieldErrors.terms}</p>}
                  </div>
                )}

                {/* Service Agreement */}
                {agreementEnabled && (
                  <div className="space-y-1">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input type="checkbox" checked={agreementAccepted}
                        onChange={(e) => { setAgreementAccepted(e.target.checked); if (e.target.checked) setFieldErrors((err) => { const n = { ...err }; delete n.contract; return n; }); }}
                        className="mt-0.5 flex-shrink-0 w-4 h-4 rounded border-gray-300 text-[#3486cf] focus:ring-navy" />
                      <span className="text-sm text-gray-600">
                        I have read and agree to the{" "}
                        <button type="button" onClick={() => setShowAgreement(true)} className="text-[#3486cf] underline underline-offset-2 hover:opacity-70">Service Agreement</button>.
                      </span>
                    </label>
                    {fieldErrors.contract && <p className="text-xs text-red-500 ml-7">{fieldErrors.contract}</p>}
                  </div>
                )}

                {paymentsDisabled ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                    <p className="text-sm font-semibold text-amber-800">Online payment unavailable</p>
                    <p className="text-xs text-amber-700 mt-1">This studio is temporarily unable to accept online payments. Please contact the studio directly to complete your booking.</p>
                  </div>
                ) : (
                  <button onClick={initPayment} disabled={initLoading} className="btn-book-primary">
                    {initLoading
                      ? <span className="flex items-center justify-center gap-2"><span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />Creating booking…</span>
                      : chargeAmount < 0.5 ? "Confirm Booking →" : "Continue to Payment →"}
                  </button>
                )}
                {initError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-3"><p className="text-sm text-red-700">{initError}</p></div>
                )}
              </div>
            )}

            {/* Stripe */}
            {clientSecret && (
              <div className="card">
                <p className="font-semibold text-[#0F172A] text-sm uppercase tracking-wider mb-4">Payment</p>
                <Elements stripe={stripePromise} options={{
                  clientSecret,
                  appearance: { theme: "stripe", variables: { colorPrimary: "#3486cf", fontFamily: "DM Sans, sans-serif", borderRadius: "2px", colorBackground: "#ffffff" } },
                }}>
                  <PaymentForm payLabel={payLabel} onSuccess={handleSuccess}
                    onError={() => bookingAnalytics.paymentFailed({ tenantId, stage: "stripe", value: chargeAmount })} />
                </Elements>
              </div>
            )}

            {!clientSecret && (
              <button onClick={() => router.push(prevStep("checkout"))} className="btn-outline">← Back</button>
            )}
          </div>

          {/* ── Right: editable order summary (first on mobile so the total is visible before the pay button) ── */}
          <div className="space-y-4 order-1 lg:order-2">
            <div className="card lg:sticky lg:top-6 space-y-4">
              <p className="font-semibold text-[#0F172A] text-sm uppercase tracking-wider">Order Summary</p>

              {/* Property (editable) */}
              {fullAddress && (
                <div className="border-b border-gray-100 pb-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Property</p>
                    <button onClick={() => router.push(stepHref("property"))} className="text-xs text-[#3486cf] hover:underline">Edit</button>
                  </div>
                  <p className="text-sm font-medium text-[#0F172A] mt-1">{fullAddress}</p>
                  <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-500">
                    <span className="capitalize">{propertyType || "Residential"}</span>
                    {squareFootage && (() => {
                      const pMode = catalog?.pricingConfig?.mode || "sqft";
                      const valLabel = pMode === "photos" ? "photos" : pMode === "custom" ? (catalog?.pricingConfig?.customGateLabel || "value").toLowerCase() : (catalog?.pricingConfig?.unit === "sqm" ? "m²" : "sq ft");
                      return (<><span className="text-gray-300">·</span><span>{Number(squareFootage).toLocaleString()} {valLabel}</span></>);
                    })()}
                  </div>
                </div>
              )}

              {/* Schedule (editable) */}
              {hasScheduleStage && scheduleLabel && (
                <div className="border-b border-gray-100 pb-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Schedule</p>
                    <button onClick={() => router.push(stepHref("schedule"))} className="text-xs text-[#3486cf] hover:underline">Edit</button>
                  </div>
                  <p className="text-sm font-medium text-[#0F172A] mt-1">{scheduleLabel}</p>
                </div>
              )}

              {/* Services (editable) */}
              <div className="border-b border-gray-100 pb-3">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Services</p>
                  <button onClick={() => router.push(stepHref("services"))} className="text-xs text-[#3486cf] hover:underline">Edit</button>
                </div>
                <div className="space-y-2 text-sm">
                  {pkgItems.map((pkg) => (
                    <div key={pkg.id} className="flex justify-between gap-2">
                      <span className="text-[#0F172A] font-medium flex-1">{pkg.name}{lineLabel(pkg) ? ` · ${lineLabel(pkg)}` : ""}</span>
                      <span className="text-[#3486cf] font-semibold flex-shrink-0">{formatPrice(linePrice(pkg))}</span>
                    </div>
                  ))}
                  {svcItems.map((s) => (
                    <div key={s.id} className="flex justify-between gap-2">
                      <span className="text-[#0F172A] flex-1">{s.name}{lineLabel(s) ? ` · ${lineLabel(s)}` : ""}</span>
                      <span className="text-[#3486cf] flex-shrink-0">{formatPrice(linePrice(s))}</span>
                    </div>
                  ))}
                  {adnItems.map((a) => (
                    <div key={a.id} className="flex justify-between gap-2 text-gray-600">
                      <span className="flex-1">+ {a.name}{lineLabel(a) ? ` · ${lineLabel(a)}` : ""}</span>
                      <span className="flex-shrink-0">{formatPrice(linePrice(a))}</span>
                    </div>
                  ))}
                  {pricing?.travelFee > 0 && (
                    <div className="flex justify-between gap-2 text-gray-500">
                      <span className="flex-1">Travel fee</span>
                      <span className="flex-shrink-0">{formatPrice(pricing.travelFee)}</span>
                    </div>
                  )}
                  {effTip > 0 && (
                    <div className="flex justify-between gap-2 text-gray-500">
                      <span className="flex-1">Tip</span>
                      <span className="flex-shrink-0">{formatPrice(effTip)}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Ongoing plans (retainers) — billed separately */}
              {retItems.length > 0 && (
                <div className="border-b border-gray-100 pb-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 mb-1.5">Ongoing Plans</p>
                  {retItems.map((r) => {
                    const per = r.interval === "year" ? "yr" : r.interval === "quarter" ? "qtr" : "mo";
                    return (
                      <div key={r.id} className="flex justify-between gap-2 text-sm">
                        <span className="text-[#0F172A] flex-1">{r.name}</span>
                        {Number(r.price) > 0 && <span className="text-gray-500 flex-shrink-0">{formatPrice(Number(r.price))}/{per}</span>}
                      </div>
                    );
                  })}
                  <p className="text-[11px] text-gray-400 mt-1.5">Invoiced separately — not included in the total.</p>
                </div>
              )}

              {/* Totals */}
              <div className="space-y-1.5 text-sm">
                {(() => {
                  const promoDiscount   = pricing?.discount || 0;
                  const partnerDiscount = partner?.discount || 0;
                  const usePartner      = partnerDiscount > promoDiscount;
                  const shownDiscount   = usePartner ? partnerDiscount : promoDiscount;
                  return shownDiscount > 0 ? (
                    <div className="flex justify-between text-green-600">
                      <span>{usePartner ? `${partner.label} (${partner.percent}% off)` : `Promo${promoCode ? ` (${promoCode})` : ""}`}</span>
                      <span>−{formatPrice(shownDiscount)}</span>
                    </div>
                  ) : null;
                })()}
                <div className="flex justify-between font-semibold">
                  <span>Total</span>
                  <span className="text-[#3486cf]">{formatPrice(effectiveTotal)}</span>
                </div>
                {!effectivePayFull && deposit > 0 && (
                  <>
                    <div className="flex justify-between text-gold-dark font-medium">
                      <span>{depLabel} today</span>
                      <span>{formatPrice(deposit + effTip)}</span>
                    </div>
                    <div className="flex justify-between text-gray-400">
                      <span>Balance due at delivery</span>
                      <span>{formatPrice(effBalance)}</span>
                    </div>
                  </>
                )}
                {effectivePayFull && (
                  <div className="flex justify-between text-green-700 font-medium">
                    <span>{noUpfront ? "Due after your shoot" : "Paying in full today"}</span>
                    <span>{formatPrice(effectiveTotal + effTip)}</span>
                  </div>
                )}
              </div>

              {/* Promo (collapsible) */}
              <div className="pt-3 border-t border-gray-100">
                {!promoOpen ? (
                  <button type="button" onClick={() => setPromoOpen(true)} className="text-xs text-[#3486cf] hover:underline">
                    + Add promo code
                  </button>
                ) : (
                  <>
                    <p className="text-xs text-gray-400 mb-2 uppercase tracking-wide font-medium">Promo Code</p>
                    <div className="flex gap-2">
                      <input type="text" value={promoInput}
                        onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); if (promoMsg) { setPromoMsg(null); clearPromo(); } }}
                        placeholder="Enter code" className="input-field flex-1 text-sm font-mono uppercase"
                        onKeyDown={(e) => e.key === "Enter" && applyPromo()} />
                      <button type="button" onClick={applyPromo} disabled={promoLoading || !promoInput.trim()} className="btn-outline text-sm px-3 whitespace-nowrap">
                        {promoLoading ? "…" : "Apply"}
                      </button>
                    </div>
                    {promoMsg && <p className={`text-xs mt-1.5 ${promoMsg.ok ? "text-green-600" : "text-red-500"}`}>{promoMsg.text}</p>}
                  </>
                )}
              </div>

              <div className="bg-cream rounded-xl p-3 text-xs text-gray-500 leading-relaxed">
                {noUpfront
                  ? "No payment is collected now. We'll confirm your booking and invoice you separately."
                  : effectivePayFull
                    ? "Paid in full — media will be available for immediate download after your shoot."
                    : (catalog?.bookingConfig?.availability?.mode === "real" && !catalog?.bookingConfig?.requireScheduleApproval)
                      ? "Your selected time is confirmed instantly. The remaining balance is due when media is delivered."
                      : "Your booking will show as Requested until our team confirms your time. The remaining balance is due when media is delivered."}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
