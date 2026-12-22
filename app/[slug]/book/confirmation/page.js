"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
import { formatPrice } from "@/lib/catalogUtils";
import { formatFullAddress } from "@/lib/address";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";

// Brand accent — resolved from the tenant brand color the layout injects as
// --color-primary (TenantBookLayout), so this page is white-labeled like the
// rest of the flow instead of the old hardcoded #3486cf.
const P = "var(--color-primary, #3486cf)";
const tint = (pct) => `color-mix(in srgb, ${P} ${pct}%, #fff)`;

function ConfirmationContent() {
  const params       = useParams();
  const router       = useBookingNav();
  const preview      = useBookingPreview();
  const isPreview    = !!preview?.enabled;
  const searchParams = useSearchParams();

  const { bookingId, clientName, clientEmail, address, unit, city, state, zip,
          preferredDate, pricing, packageIds, serviceIds, addonIds, paidInFull, setBookingResult, resetBooking, formSlug } = useBookingStore();

  const bId = searchParams.get("bookingId") || bookingId;

  // Stripe appends these to the return_url after a redirect-based / wallet payment
  // (Link, bank debits, Apple/Google Pay fallbacks). We finalize such payments here
  // — the card path already verified before routing, so these are only set on return.
  const returnedPi       = searchParams.get("payment_intent");
  const redirectStatus   = searchParams.get("redirect_status");
  const processingFlag   = searchParams.get("processing") === "1";

  // "processing" = delayed payment method still settling (shown as a distinct state).
  const [processing, setProcessing] = useState(processingFlag || redirectStatus === "processing");

  // Is the chosen time confirmed instantly, or does it await team approval?
  // Real-availability tenants with no manual approval confirm on the spot.
  const [status, setStatus] = useState(null); // "confirmed" | "requested" | null (unknown)

  // Tenant catalog — used to resolve the selected package/service/add-on NAMES
  // (the store only holds IDs) so the summary lists real line items, not totals only.
  const [catalog, setCatalog] = useState(null);

  // Finalize a redirect-returned payment server-side (idempotent; webhook also reconciles).
  useEffect(() => {
    if (isPreview || !bId || !returnedPi) return;
    if (redirectStatus && redirectStatus !== "succeeded" && redirectStatus !== "processing") return;
    let active = true;
    fetch("/api/bookings/verify-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: bId, paymentIntentId: returnedPi, slug: params?.slug }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        setProcessing(false);
        setBookingResult(bId, d.paidInFull ?? paidInFull);
      })
      .catch(() => { /* webhook will reconcile */ });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bId, returnedPi, redirectStatus]);

  useEffect(() => {
    const decide = (data) => {
      setCatalog(data || {});
      const av = data?.bookingConfig?.availability;
      const instant = av?.mode === "real" && !data?.bookingConfig?.requireScheduleApproval;
      setStatus(instant ? "confirmed" : "requested");
    };
    if (isPreview) { decide(preview.catalog || {}); return; }
    let active = true;
    const url = `/api/tenant-public/${params.slug}/catalog${formSlug ? `?form=${encodeURIComponent(formSlug)}` : ""}`;
    fetch(url)
      .then((r) => r.json())
      .then((data) => { if (active) decide(data); })
      .catch(() => { if (active) setStatus("requested"); });
    return () => { active = false; };
  }, [params.slug, formSlug, isPreview, preview?.catalog]);

  const formattedDate = preferredDate
    ? new Date(preferredDate + "T12:00:00").toLocaleDateString("en-US", {
        weekday: "long", month: "long", day: "numeric",
      })
    : "To be confirmed";

  // Canonical, de-duplicated address (fixes "San Diego, San Diego, California").
  const fullAddress = formatFullAddress({ address, unit, city, state, zip });
  const finalTotal  = pricing?.finalTotal ?? pricing?.subtotal ?? 0;

  // Resolve selected items → display names (IDs come from the store).
  const lineItems = [
    ...(packageIds || []).map((id) => catalog?.packages?.find((p) => p.id === id)).filter(Boolean).map((p) => ({ kind: "Package", name: p.name })),
    ...(serviceIds || []).map((id) => catalog?.services?.find((s) => s.id === id)).filter(Boolean).map((s) => ({ kind: "Service", name: s.name })),
    ...(addonIds   || []).map((id) => catalog?.addons?.find((a) => a.id === id)).filter(Boolean).map((a) => ({ kind: "Add-on", name: a.name })),
  ];

  const confirmed = status === "confirmed";
  const heading   = processing
    ? "Payment Processing"
    : confirmed ? "Your Shoot Is Confirmed" : "Booking Request Received";
  const subline   = processing
    ? "This can take a moment for some payment methods."
    : confirmed ? "Your shoot is confirmed."
    : "We'll review your request and confirm your time within 24 hours.";

  return (
    <div className="step-container py-16">
      <div className="max-w-lg mx-auto">
        {/* Status icon */}
        <div className="flex flex-col items-center text-center mb-10">
          {processing ? (
            <div className="w-16 h-16 rounded-full flex items-center justify-center mb-5" style={{ background: tint(10) }}>
              <span className="w-6 h-6 rounded-full animate-spin" style={{ border: `2px solid ${tint(30)}`, borderTopColor: P }} />
            </div>
          ) : (
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-5">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
          )}
          <h1 className="font-display text-4xl mb-3" style={{ color: P }}>{heading}</h1>
          <p className="text-gray-500 max-w-sm">
            {processing
              ? <>We&apos;ll email <span className="font-medium text-[#0F172A]">{clientEmail || "you"}</span> as soon as your payment clears and your booking is finalized.</>
              : <>
                  {/* Honest wording: we don't know here whether the email was
                      accepted for sending, so we never assert it already "has been
                      sent" (audit constraint). */}
                  {clientEmail
                    ? <>A confirmation email is on its way to <span className="font-medium text-[#0F172A]">{clientEmail}</span>.</>
                    : "You'll receive an email confirmation shortly."}
                  {" "}{subline}
                </>}
          </p>
        </div>

        {/* Booking details card */}
        <div className="card space-y-3 mb-6">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <p className="font-semibold text-[#0F172A] text-sm uppercase tracking-wider">Booking Details</p>
            {status && (
              <span className={`text-xs px-2 py-0.5 rounded-xl font-medium border ${confirmed ? "bg-green-50 text-green-700 border-green-200" : "bg-amber-50 text-amber-700 border-amber-200"}`}>
                {confirmed ? "Confirmed" : "Requested"}
              </span>
            )}
          </div>

          {clientName && (
            <div className="flex justify-between text-sm">
              <span className="text-gray-400">Name</span>
              <span className="font-medium text-[#0F172A]">{clientName}</span>
            </div>
          )}
          {fullAddress && (
            <div className="flex justify-between text-sm gap-4">
              <span className="text-gray-400 flex-shrink-0">Property</span>
              <span className="font-medium text-[#0F172A] text-right">{fullAddress}</span>
            </div>
          )}
          <div className="flex justify-between text-sm">
            <span className="text-gray-400">{confirmed ? "Shoot date" : "Requested date"}</span>
            <span className="font-medium text-[#0F172A]">{formattedDate}</span>
          </div>
          {bId && (
            <div className="flex justify-between text-sm">
              <span className="text-gray-400">Booking ID</span>
              <span className="font-mono text-xs text-gray-500">{bId.slice(0, 8).toUpperCase()}</span>
            </div>
          )}

          {/* Selected items — real line items, not just a total. */}
          {lineItems.length > 0 && (
            <div className="border-t border-gray-100 pt-3 space-y-1.5">
              {lineItems.map((it, i) => (
                <div key={i} className="flex justify-between text-sm gap-4">
                  <span className="text-gray-400 flex-shrink-0">{it.kind}</span>
                  <span className="font-medium text-[#0F172A] text-right">{it.name}</span>
                </div>
              ))}
            </div>
          )}

          {/* Payment summary */}
          {pricing && (
            <div className="border-t border-gray-100 pt-3 space-y-1.5">
              {finalTotal > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-400">Total</span>
                  <span className="font-medium text-[#0F172A]">{formatPrice(finalTotal)}</span>
                </div>
              )}
              {paidInFull ? (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-400">Paid in full</span>
                  <span className="font-semibold text-green-600">{formatPrice(finalTotal)}</span>
                </div>
              ) : pricing.deposit > 0 ? (
                <>
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-400">Deposit paid</span>
                    <span className="font-semibold text-green-600">{formatPrice(pricing.deposit)}</span>
                  </div>
                  {pricing.balance > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-400">Balance due at delivery</span>
                      <span className="font-medium text-[#0F172A]">{formatPrice(pricing.balance)}</span>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* What's next */}
        <div className="rounded-xl p-5 mb-8 space-y-3" style={{ background: tint(4) }}>
          <p className="font-semibold text-sm" style={{ color: P }}>What happens next?</p>
          <ol className="space-y-2 text-sm text-gray-600">
            {(confirmed
              ? [
                  "Your shoot is confirmed for the date and time above.",
                  "You'll receive a calendar confirmation and reminders by email.",
                  "Your photographer will arrive and capture the property.",
                  "Media will be delivered to your gallery link — balance due upon delivery.",
                ]
              : [
                  "We'll review your request and confirm availability.",
                  "You'll receive a confirmation email with your scheduled shoot time.",
                  "Your photographer will arrive and capture the property.",
                  "Media will be delivered to your gallery link — balance due upon delivery.",
                ]
            ).map((step, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-5 h-5 rounded-full text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5" style={{ background: tint(10), color: P }}>
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex gap-3 justify-center">
          <button
            onClick={() => { resetBooking(); router.push(`/${params.slug}/book`); }}
            className="btn-outline px-8 py-3 text-sm"
          >
            Book another shoot
          </button>
        </div>
      </div>
    </div>
  );
}

export default function TenantConfirmationPage() {
  return (
    <Suspense fallback={
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="w-5 h-5 rounded-full animate-spin" style={{ border: `2px solid ${tint(30)}`, borderTopColor: P }} />
      </div>
    }>
      <ConfirmationContent />
    </Suspense>
  );
}
