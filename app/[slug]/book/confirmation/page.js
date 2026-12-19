"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
import { formatPrice } from "@/lib/catalogUtils";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";

const ACCENT = "#3486cf";

// ── small, dependency-free time helpers (client-side display only) ───────────
function isClock(v) { return typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v.trim()); }
function fmtClock(v) {
  if (!isClock(v)) return typeof v === "string" ? v : "";
  const [h, m] = v.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ap}`;
}
function addMinutesToClock(v, mins) {
  if (!isClock(v)) return "";
  const [h, m] = v.split(":").map(Number);
  const total = h * 60 + m + (Number(mins) || 0);
  const nh = Math.floor((total % 1440) / 60);
  const nm = total % 60;
  return `${String(nh).padStart(2, "0")}:${String(nm).padStart(2, "0")}`;
}
// Google Calendar "YYYYMMDDTHHMMSS" local-time string (no timezone suffix = floating).
function gcalStamp(dateStr, clock) {
  if (!dateStr || !isClock(clock)) return null;
  const [h, m] = clock.split(":").map(Number);
  return `${dateStr.replace(/-/g, "")}T${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}00`;
}
function gcalUrl({ title, dateStr, start, durationMin, address }) {
  const s = gcalStamp(dateStr, start);
  const e = gcalStamp(dateStr, addMinutesToClock(start, durationMin));
  if (!s || !e) return null;
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${s}/${e}`,
  });
  if (address) p.set("location", address);
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

function ConfirmationContent() {
  const params       = useParams();
  const router       = useBookingNav();
  const preview      = useBookingPreview();
  const isPreview    = !!preview?.enabled;
  const searchParams = useSearchParams();

  const store = useBookingStore();
  const {
    bookingId, clientName, clientEmail, clientPhone,
    address, unit, city, state, zip,
    squareFootage, propertyType,
    preferredDate, preferredTime, preferredTimeSpecific, twilightTime,
    pricing, travelFee, discount,
    packageIds, serviceIds, addonIds,
    paidInFull, setBookingResult, resetBooking, formSlug,
  } = store;

  // Accept either the legacy ?bookingId= or the newer ?booking= param, then the
  // in-session store id. Never fetch a booking by id alone — this id only drives
  // display of the just-completed booking the client already holds in session.
  const bId = searchParams.get("bookingId") || searchParams.get("booking") || bookingId;

  // Stripe appends these to the return_url after redirect / wallet payments.
  const returnedPi     = searchParams.get("payment_intent");
  const redirectStatus = searchParams.get("redirect_status");
  const processingFlag = searchParams.get("processing") === "1";

  const [processing, setProcessing] = useState(processingFlag || redirectStatus === "processing");
  const [status, setStatus]   = useState(null);   // "confirmed" | "requested" | null
  const [catalog, setCatalog] = useState(isPreview ? (preview.catalog || null) : null);
  const [signedIn, setSignedIn] = useState(null); // null = unknown, true/false once resolved

  // Finalize a redirect-returned payment server-side (idempotent).
  useEffect(() => {
    if (isPreview || !bId || !returnedPi) return;
    if (redirectStatus && redirectStatus !== "succeeded" && redirectStatus !== "processing") return;
    let active = true;
    fetch("/api/bookings/verify-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: bId, paymentIntentId: returnedPi }),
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

  // Load the catalog (line-item names/prices/image, business name, prep guide) and
  // decide whether the appointment is instantly confirmed or awaits approval.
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

  // Resolve auth status for the client-portal CTA (defaults to guest if uncertain).
  useEffect(() => {
    if (isPreview) { setSignedIn(false); return; }
    try {
      const unsub = onAuthStateChanged(auth, (u) => setSignedIn(!!u));
      return () => unsub();
    } catch { setSignedIn(false); }
  }, [isPreview]);

  // ── Derived display values ────────────────────────────────────────────────
  const firstName = (clientName || "").trim().split(/\s+/)[0] || "";
  const businessName = catalog?.businessName || store.tenantName || "the studio";
  const prepGuide = catalog?.form?.prepGuide?.enabled && catalog?.form?.prepGuide?.url
    ? catalog.form.prepGuide : null;

  const confirmed = status === "confirmed";
  const durationMin = Number(catalog?.bookingConfig?.availability?.defaultDuration) || 120;

  const streetLine = [address, unit].filter(Boolean).join(", ");
  const fullAddress = [streetLine, city, state, zip].filter(Boolean).join(", ");

  const formattedDate = preferredDate
    ? new Date(preferredDate + "T12:00:00").toLocaleDateString("en-US", {
        weekday: "long", month: "long", day: "numeric", year: "numeric",
      })
    : "To be confirmed";

  // Daytime clock: a specific time if captured, else the named window.
  const daytimeClock = isClock(preferredTimeSpecific) ? preferredTimeSpecific : null;
  const daytimeLabel = daytimeClock
    ? `${fmtClock(daytimeClock)}${daytimeClock ? ` – ${fmtClock(addMinutesToClock(daytimeClock, durationMin))}` : ""}`
    : (preferredTime ? preferredTime.charAt(0).toUpperCase() + preferredTime.slice(1) : "To be confirmed");
  const hasTwilight = isClock(twilightTime);
  const twilightLabel = hasTwilight
    ? `${fmtClock(twilightTime)} – ${fmtClock(addMinutesToClock(twilightTime, durationMin))}`
    : "";

  // Line items resolved from the catalog so names/prices never drift from the cart.
  const lineItems = useMemo(() => {
    const c = catalog || {};
    const byIds = (arr, ids) => (Array.isArray(arr) ? arr : []).filter((x) => (ids || []).includes(x.id));
    const pkgs = byIds(c.packages, packageIds);
    const svcs = byIds(c.services, serviceIds);
    const adds = byIds(c.addons, addonIds);
    return { pkgs, svcs, adds };
  }, [catalog, packageIds, serviceIds, addonIds]);

  const productImage = lineItems.pkgs.find((p) => p.photoUrl)?.photoUrl || null;
  const includedNames = lineItems.pkgs.flatMap((p) => Array.isArray(p.includeNames) ? p.includeNames : []);

  // Payment figures (authoritative values the client paid; no fabricated receipts).
  const subtotal   = pricing?.subtotal ?? null;
  const orderTotal = pricing?.finalTotal ?? pricing?.total ?? pricing?.subtotal ?? 0;
  const deposit    = pricing?.deposit ?? 0;
  const balance    = pricing?.balance ?? Math.max(0, orderTotal - deposit);
  const travel     = pricing?.travelFee ?? travelFee ?? 0;
  const disc       = pricing?.discount ?? discount ?? 0;
  const amountPaid = processing ? 0 : (paidInFull ? orderTotal : deposit);
  const outstanding = paidInFull ? 0 : Math.max(0, orderTotal - amountPaid);

  // ── CTA target (never exposes a booking by id alone — this route enforces
  // authenticated ownership; guests are prompted to sign in / verify there) ───
  const bookingHref = bId ? `/dashboard/bookings/${bId}` : "/dashboard/bookings";
  const ctaLabel = signedIn ? "View in Client Portal"
    : signedIn === false ? "View My Booking"
    : "View My Booking"; // default when auth is uncertain

  // Calendar links only for a confirmed appointment (Part 2).
  const calDaytime = confirmed && daytimeClock
    ? gcalUrl({ title: `Photo shoot — ${streetLine || "your property"}`, dateStr: preferredDate, start: daytimeClock, durationMin, address: fullAddress })
    : null;
  const calTwilight = confirmed && hasTwilight
    ? gcalUrl({ title: `Twilight shoot — ${streetLine || "your property"}`, dateStr: preferredDate, start: twilightTime, durationMin, address: fullAddress })
    : null;

  // ── Heading & subline (independent appointment vs. payment messaging) ───────
  const heading = processing
    ? "Payment processing"
    : firstName
      ? (confirmed ? `You're confirmed, ${firstName}!` : `Thank you, ${firstName}!`)
      : (confirmed ? "You're confirmed!" : "Thank you!");
  const subline = processing
    ? "This can take a moment for some payment methods."
    : confirmed
      ? "Your shoot is booked. The details are below."
      : "We've received your booking request. The details are below.";

  const StatusBadge = () => {
    if (processing) return <Badge tone="blue">Payment processing</Badge>;
    if (confirmed)  return <Badge tone="green">Appointment confirmed</Badge>;
    return <Badge tone="amber">Booking request received</Badge>;
  };

  return (
    <div className="step-container py-14">
      <div className="mx-auto" style={{ maxWidth: 940 }}>
        {/* Header */}
        <div className="flex flex-col items-center text-center mb-10">
          {processing ? (
            <div className="w-16 h-16 rounded-full flex items-center justify-center mb-5" style={{ background: `${ACCENT}1a` }}>
              <span className="w-6 h-6 rounded-full animate-spin" style={{ border: `2px solid ${ACCENT}44`, borderTopColor: ACCENT }} />
            </div>
          ) : (
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-5">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
          )}
          <h1 className="font-display text-4xl mb-3" style={{ color: ACCENT }}>{heading}</h1>
          <p className="text-gray-500 max-w-md">
            {clientEmail
              ? <>A confirmation has been sent to <span className="font-medium text-[#0F172A]">{clientEmail}</span>. {subline}</>
              : <>{subline} You&apos;ll receive an email confirmation shortly.</>}
          </p>
        </div>

        {/* Two-column summary */}
        <div className="grid gap-5 md:grid-cols-2 mb-6">
          {/* LEFT — Your Shoot */}
          <div className="card">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-3">
              <p className="font-semibold text-[#0F172A] text-sm uppercase tracking-wider">Your Shoot</p>
              <StatusBadge />
            </div>

            {productImage && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={productImage} alt="" className="w-full h-40 object-cover rounded-lg mb-3" />
            )}

            {fullAddress && (
              <div className="mb-3">
                <p className="text-xs text-gray-400 mb-0.5">Property</p>
                <p className="font-medium text-[#0F172A] leading-snug">{fullAddress}</p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {[propertyType, squareFootage ? `${Number(squareFootage).toLocaleString()} sq ft` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
            )}

            <Row label={confirmed ? "Date" : "Requested date"} value={formattedDate} />
            <Row label={hasTwilight ? "Daytime" : "Time"} value={daytimeLabel} />
            {hasTwilight && <Row label="Twilight" value={twilightLabel} />}

            {lineItems.pkgs.length > 0 && (
              <div className="border-t border-gray-100 pt-3 mt-3">
                {lineItems.pkgs.map((p) => (
                  <div key={p.id} className="flex justify-between text-sm">
                    <span className="font-medium text-[#0F172A]">{p.name}</span>
                  </div>
                ))}
                {includedNames.length > 0 && (
                  <p className="text-xs text-gray-500 mt-1 leading-relaxed">Includes: {includedNames.join(", ")}</p>
                )}
              </div>
            )}
            {(lineItems.svcs.length > 0 || lineItems.adds.length > 0) && (
              <div className="border-t border-gray-100 pt-3 mt-3 space-y-1">
                {lineItems.svcs.map((s) => (
                  <div key={s.id} className="flex justify-between text-sm">
                    <span className="text-gray-600">{s.name}</span>
                  </div>
                ))}
                {lineItems.adds.map((a) => (
                  <div key={a.id} className="flex justify-between text-sm">
                    <span className="text-gray-600">{a.name}</span>
                  </div>
                ))}
              </div>
            )}

            {bId && (
              <div className="border-t border-gray-100 pt-3 mt-3 flex justify-between text-sm">
                <span className="text-gray-400">Booking reference</span>
                <span className="font-mono text-xs text-gray-500">{bId.slice(0, 8).toUpperCase()}</span>
              </div>
            )}

            {/* Add to Calendar — confirmed appointments only (separate events) */}
            {(calDaytime || calTwilight) && (
              <div className="border-t border-gray-100 pt-3 mt-3 flex flex-wrap gap-2">
                {calDaytime && (
                  <a href={calDaytime} target="_blank" rel="noreferrer" className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-[#0F172A] hover:bg-gray-50">
                    + Add shoot to calendar
                  </a>
                )}
                {calTwilight && (
                  <a href={calTwilight} target="_blank" rel="noreferrer" className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-[#0F172A] hover:bg-gray-50">
                    + Add twilight to calendar
                  </a>
                )}
              </div>
            )}
          </div>

          {/* RIGHT — Payment Summary */}
          <div className="card">
            <p className="font-semibold text-[#0F172A] text-sm uppercase tracking-wider border-b border-gray-100 pb-3 mb-3">Payment Summary</p>

            {pricing ? (
              <div className="space-y-1.5">
                {subtotal != null && <Row label="Subtotal" value={formatPrice(subtotal)} muted />}
                {disc > 0   && <Row label="Discount" value={`– ${formatPrice(disc)}`} muted />}
                {travel > 0 && <Row label="Travel fee" value={formatPrice(travel)} muted />}
                <div className="border-t border-gray-100 pt-2 mt-1">
                  <Row label="Order total" value={formatPrice(orderTotal)} strong />
                </div>

                {!processing && (
                  <div className={`rounded-lg px-3 py-2.5 mt-2 ${amountPaid > 0 ? "bg-green-50" : "bg-gray-50"}`}>
                    <div className="flex justify-between text-sm">
                      <span className={amountPaid > 0 ? "text-green-700 font-medium" : "text-gray-500"}>
                        {paidInFull ? "Paid in full" : amountPaid > 0 ? "Deposit paid" : "No payment collected"}
                      </span>
                      {amountPaid > 0 && <span className="font-semibold text-green-700">{formatPrice(amountPaid)}</span>}
                    </div>
                    {outstanding > 0 && (
                      <div className="flex justify-between text-sm mt-1">
                        <span className="text-gray-500">Balance due later</span>
                        <span className="font-medium text-[#0F172A]">{formatPrice(outstanding)}</span>
                      </div>
                    )}
                  </div>
                )}

                {processing && (
                  <p className="text-xs text-gray-500 mt-2">Your payment is still settling. We&apos;ll email your receipt as soon as it clears — no receipt is issued until the payment succeeds.</p>
                )}
              </div>
            ) : (
              <p className="text-sm text-gray-500">No payment was required for this booking.</p>
            )}
          </div>
        </div>

        {/* Primary CTA + account invitation */}
        <div className="flex flex-col items-center gap-3 mb-10">
          <a href={bookingHref} className="btn-primary px-8 py-3 text-sm" style={{ background: ACCENT, color: "#fff", borderRadius: 10, fontWeight: 600 }}>
            {ctaLabel}
          </a>
          {prepGuide && (
            <a href={prepGuide.url} target="_blank" rel="noreferrer" className="text-sm font-medium" style={{ color: ACCENT }}>
              {prepGuide.label || "View Property Preparation Guide"}
            </a>
          )}
          {signedIn === false && (
            <div className="text-center text-sm text-gray-500 mt-2 max-w-sm">
              <p>Manage all your listings in one place.</p>
              <a href="/login" className="font-medium" style={{ color: ACCENT }}>Create a free account</a>
            </div>
          )}
        </div>

        {/* What happens next — 3 columns (stack on mobile) */}
        <div className="grid gap-4 sm:grid-cols-3 mb-10">
          {(confirmed
            ? [
                { t: "Your shoot is confirmed", d: "The date and time above are locked in. Watch for a reminder before the shoot." },
                { t: "Prepare your property", d: prepGuide ? "Use the preparation guide to get your property camera-ready." : "Tidy up and get the property camera-ready before the shoot." },
                { t: "Receive your media", d: "Finished media is delivered to your gallery link after the shoot." },
              ]
            : [
                { t: "Appointment confirmation", d: `${businessName} will review your request and confirm your time.` },
                { t: "Prepare your property", d: prepGuide ? "Use the preparation guide to get your property camera-ready." : "Tidy up and get the property camera-ready before the shoot." },
                { t: "Receive your media", d: "Finished media is delivered to your gallery link after the shoot." },
              ]
          ).map((s, i) => (
            <div key={i} className="text-center sm:text-left">
              <span className="inline-flex w-7 h-7 rounded-full items-center justify-center text-xs font-bold mb-2" style={{ background: `${ACCENT}1a`, color: ACCENT }}>{i + 1}</span>
              <p className="font-semibold text-sm text-[#0F172A]">{s.t}</p>
              <p className="text-xs text-gray-500 mt-1 leading-relaxed">{s.d}</p>
            </div>
          ))}
        </div>

        {/* Understated footer */}
        <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
          <button
            onClick={() => { resetBooking(); router.push(`/${params.slug}/book`); }}
            className="btn-outline px-6 py-2.5"
          >
            Book another shoot
          </button>
          <a href={`/${params.slug}`} className="px-6 py-2.5 text-gray-500 hover:text-[#0F172A]">
            Contact {businessName}
          </a>
        </div>
      </div>
    </div>
  );
}

function Badge({ tone, children }) {
  const tones = {
    green: "bg-green-50 text-green-700 border-green-200",
    amber: "bg-amber-50 text-amber-700 border-amber-200",
    blue:  "bg-blue-50 text-blue-700 border-blue-200",
  };
  return <span className={`text-xs px-2 py-0.5 rounded-xl font-medium border ${tones[tone] || tones.amber}`}>{children}</span>;
}

function Row({ label, value, muted, strong }) {
  return (
    <div className="flex justify-between text-sm gap-4">
      <span className="text-gray-400 flex-shrink-0">{label}</span>
      <span className={`text-right ${strong ? "font-semibold text-[#0F172A]" : muted ? "text-gray-600" : "font-medium text-[#0F172A]"}`}>{value}</span>
    </div>
  );
}

export default function TenantConfirmationPage() {
  return (
    <Suspense fallback={
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="w-5 h-5 border-2 rounded-full animate-spin" style={{ borderColor: `${ACCENT}44`, borderTopColor: ACCENT }} />
      </div>
    }>
      <ConfirmationContent />
    </Suspense>
  );
}
