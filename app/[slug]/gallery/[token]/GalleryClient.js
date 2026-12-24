"use client";

import { useState, useEffect } from "react";
import { loadStripe } from "@stripe/stripe-js";
import { getAppUrl } from "@/lib/appUrl";

// ── Gallery Lightbox ──────────────────────────────────────────────────────────
function GalleryLightbox({ images, startIndex, unlocked, onClose, token }) {
  const [idx,    setIdx]    = useState(startIndex);
  const [loaded, setLoaded] = useState(false);

  const prev = () => { setLoaded(false); setIdx((i) => (i - 1 + images.length) % images.length); };
  const next = () => { setLoaded(false); setIdx((i) => (i + 1) % images.length); };

  useEffect(() => { setLoaded(false); }, [idx]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft")  prev();
      if (e.key === "Escape")     onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images.length, onClose]);

  const img = images[idx];

  // SVG repeating watermark pattern — covers exactly the image, not the dark surround
  const watermarkBg = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='90'%3E%3Ctext x='50%25' y='55%25' dominant-baseline='middle' text-anchor='middle' font-family='Arial,sans-serif' font-size='13' font-weight='700' letter-spacing='3' fill='white' fill-opacity='0.22' transform='rotate(-25 110 45)'%3EPREVIEW ONLY%3C/text%3E%3C/svg%3E\")";

  return (
    <div className="fixed inset-0 z-[200] flex flex-col" style={{ background: "rgba(10,10,12,0.97)" }} onClick={onClose}>

      {/* ── Top bar ── */}
      <div className="flex items-center justify-between px-4 py-3 flex-shrink-0" onClick={(e) => e.stopPropagation()}
        style={{ background: "linear-gradient(to bottom, rgba(0,0,0,0.7), transparent)" }}>
        <span className="text-white/50 text-sm tabular-nums font-medium">
          {idx + 1} <span className="text-white/25 mx-0.5">/</span> {images.length}
        </span>
        {img?.fileName && (
          <span className="text-white/30 text-xs truncate max-w-[40%] text-center hidden sm:block tracking-wide">
            {img.fileName}
          </span>
        )}
        <button onClick={onClose} aria-label="Close"
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl font-semibold text-sm transition-all select-none"
          style={{ background: "rgba(255,255,255,0.12)", color: "rgba(255,255,255,0.85)" }}
          onMouseEnter={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.22)"}
          onMouseLeave={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.12)"}>
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none">
            <path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          Close
        </button>
      </div>

      {/* ── Image area ── */}
      <div className="flex-1 flex items-center justify-center min-h-0 relative" onClick={onClose}>

        {/* Left arrow */}
        {images.length > 1 && (
          <button onClick={(e) => { e.stopPropagation(); prev(); }} aria-label="Previous"
            className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full flex items-center justify-center transition-all"
            style={{ background: "rgba(255,255,255,0.08)", backdropFilter: "blur(8px)" }}
            onMouseEnter={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.18)"}
            onMouseLeave={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.08)"}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="white" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
        )}

        {/* Tight image wrapper — watermark clips to image bounds */}
        <div className="flex items-center justify-center w-full h-full px-16 sm:px-20" onClick={(e) => e.stopPropagation()}>
          <div className="relative" style={{ display: "inline-flex", maxWidth: "100%", maxHeight: "100%" }}>
            {!loaded && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-8 h-8 border-2 rounded-full animate-spin"
                  style={{ borderColor: "rgba(255,255,255,0.15)", borderTopColor: "rgba(255,255,255,0.7)" }} />
              </div>
            )}
            {unlocked ? (
              <img
                key={img?.url}
                src={img?.url}
                alt={img?.fileName || `Photo ${idx + 1}`}
                draggable={false}
                onLoad={() => setLoaded(true)}
                className="block select-none"
                style={{
                  maxHeight: "calc(100vh - 160px)",
                  maxWidth: "100%",
                  objectFit: "contain",
                  opacity: loaded ? 1 : 0,
                  transition: "opacity 0.18s ease",
                  boxShadow: loaded ? "0 8px 48px rgba(0,0,0,0.6)" : "none",
                }}
              />
            ) : (
              // Locked: the preview endpoint already returns a WATERMARKED,
              // downscaled derivative, so serving it as an <img> is safe (a
              // "Save Image" only ever grabs the watermarked preview). Unlike a
              // background <div>, an <img> fires onLoad/onError, so the spinner
              // actually clears instead of spinning forever.
              <img
                key={img?.key || img?.url}
                src={img?.key && token ? `/api/gallery/preview-image?token=${token}&key=${encodeURIComponent(img.key)}` : img?.url}
                alt={img?.fileName || `Photo ${idx + 1}`}
                draggable={false}
                onLoad={() => setLoaded(true)}
                onError={() => setLoaded(true)}
                onContextMenu={(e) => e.preventDefault()}
                className="block select-none"
                style={{
                  maxHeight: "calc(100vh - 160px)",
                  maxWidth: "100%",
                  objectFit: "contain",
                  opacity: loaded ? 1 : 0,
                  transition: "opacity 0.18s ease",
                  pointerEvents: "none",
                  WebkitTouchCallout: "none",
                  WebkitUserSelect: "none",
                  userSelect: "none",
                  boxShadow: loaded ? "0 8px 48px rgba(0,0,0,0.6)" : "none",
                }}
              />
            )}
            {/* Watermark — positioned over the image only */}
            {!unlocked && (
              <div className="absolute inset-0 pointer-events-none select-none"
                style={{
                  backgroundImage: watermarkBg,
                  backgroundRepeat: "repeat",
                  userSelect: "none",
                  WebkitUserSelect: "none",
                }} />
            )}
          </div>
        </div>

        {/* Right arrow */}
        {images.length > 1 && (
          <button onClick={(e) => { e.stopPropagation(); next(); }} aria-label="Next"
            className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full flex items-center justify-center transition-all"
            style={{ background: "rgba(255,255,255,0.08)", backdropFilter: "blur(8px)" }}
            onMouseEnter={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.18)"}
            onMouseLeave={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.08)"}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="white" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        )}
      </div>

      {/* ── Thumbnail strip ── */}
      {images.length > 1 && (
        <div className="flex-shrink-0 flex items-center gap-1.5 px-4 pb-4 pt-2 overflow-x-auto"
          style={{ background: "linear-gradient(to top, rgba(0,0,0,0.7), transparent)" }}
          onClick={(e) => e.stopPropagation()}>
          {images.map((im, i) => (
            <button key={i} onClick={() => { setLoaded(false); setIdx(i); }}
              className="flex-shrink-0 overflow-hidden transition-all"
              style={{
                width: 52, height: 36,
                borderRadius: 6,
                outline: i === idx ? "2px solid rgba(255,255,255,0.8)" : "2px solid transparent",
                outlineOffset: 2,
                opacity: i === idx ? 1 : 0.4,
              }}>
              <img src={im.url} alt="" className="w-full h-full object-cover" draggable={false} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Video Player Modal ─────────────────────────────────────────────────────────
// Opens only when a video card is selected, so sections don't carry permanent
// players. Preserves playback proportions (16:9), fullscreen, external embeds,
// the preview watermark while locked, and the full-res download when unlocked.
function VideoPlayerModal({ item, name, unlocked, primary, onClose }) {
  useEffect(() => {
    function onKey(e) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center p-4"
      style={{ background: "rgba(10,10,12,0.96)" }} onClick={onClose}>
      <div className="w-full flex justify-end max-w-5xl mb-3" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} aria-label="Close"
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl font-semibold text-sm transition-all select-none"
          style={{ background: "rgba(255,255,255,0.12)", color: "rgba(255,255,255,0.85)" }}>
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none">
            <path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          Close
        </button>
      </div>
      <div className="relative w-full max-w-5xl rounded-2xl overflow-hidden bg-black"
        style={{ aspectRatio: "16/9" }} onClick={(e) => e.stopPropagation()}>
        {item.type === "embed" ? (
          <iframe src={item.url} title="Video Tour"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen className="w-full h-full" />
        ) : (
          <video src={item.v.webVideoUrl || item.v.url} className="w-full h-full" controls autoPlay playsInline />
        )}
        {/* Branding / preview watermark over playback (never baked into the file). */}
        {name && (
          <div className="absolute top-2 left-3 pointer-events-none select-none text-white/25 text-[11px] font-semibold tracking-wide"
            style={{ textShadow: "0 1px 2px rgba(0,0,0,0.45)" }}>
            {name}
          </div>
        )}
        {!unlocked && name && (
          <div className="absolute inset-0 pointer-events-none select-none flex items-center justify-center overflow-hidden">
            <span style={{ transform: "rotate(-24deg)", color: "rgba(255,255,255,0.10)", fontSize: "clamp(16px,4.5vw,40px)", fontWeight: 800, letterSpacing: "0.08em", whiteSpace: "nowrap", textShadow: "0 1px 3px rgba(0,0,0,0.25)" }}>
              {name} · PREVIEW
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

// Optional gratuity for the photographer, added ON TOP of the balance. Sent to
// the server as tipCents; the server tracks it separately so a tip never counts
// toward covering the service price.
function GalleryTipPicker({ balance, tipCents, setTipCents, primary }) {
  const [custom, setCustom] = useState("");
  const [mode, setMode] = useState("none");
  const pct = (p) => Math.round(balance * p * 100);
  const presets = [
    { id: "none", label: "No tip", cents: 0 },
    { id: "p10",  label: "10%",    cents: pct(0.10) },
    { id: "p15",  label: "15%",    cents: pct(0.15) },
    { id: "p20",  label: "20%",    cents: pct(0.20) },
  ];
  function choose(p) { setMode(p.id); setTipCents(p.cents); }
  function onCustom(v) {
    setMode("custom");
    setCustom(v);
    const n = Math.round(parseFloat(v) * 100);
    setTipCents(Number.isFinite(n) && n > 0 ? n : 0);
  }
  return (
    <div className="mt-4 max-w-lg">
      <p className="text-sm text-gray-600 mb-2">Add a tip for your photographer? <span className="text-gray-400">(optional)</span></p>
      <div className="grid grid-cols-4 gap-2 mb-2">
        {presets.map((p) => {
          const active = mode === p.id;
          return (
            <button key={p.id} type="button" onClick={() => choose(p)}
              className="py-2 rounded-lg text-sm font-semibold border transition-colors"
              style={active
                ? { background: primary, borderColor: primary, color: "#fff" }
                : { background: "#fff", borderColor: "#e5e7eb", color: "#4b5563" }}>
              {p.label}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2 rounded-lg border px-3 py-2"
        style={{ borderColor: mode === "custom" ? primary : "#e5e7eb" }}>
        <span className="text-gray-400 text-sm">$</span>
        <input type="number" min="0" step="1" inputMode="decimal" placeholder="Custom amount"
          value={custom} onChange={(e) => onCustom(e.target.value)} onFocus={() => setMode("custom")}
          className="flex-1 text-sm outline-none bg-transparent" />
      </div>
      {tipCents > 0 && (
        <p className="text-sm text-gray-500 mt-2">
          Balance ${balance} + tip ${(tipCents / 100).toFixed(2)} =
          <strong className="text-gray-900"> ${(balance + tipCents / 100).toFixed(2)}</strong>
        </p>
      )}
    </div>
  );
}

function BalanceForm({ clientSecret, balance, onSuccess, primary }) {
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
      confirmParams: { return_url: window.location.href },
      redirect: "if_required",
    });
    if (stripeError) { setError(stripeError.message); setLoading(false); return; }
    if (paymentIntent?.status === "succeeded") onSuccess(paymentIntent.id);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="p-4 border border-gray-200 rounded-xl">
        <PaymentElement />
      </div>
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button type="submit" disabled={!stripe || loading}
        className="w-full py-3 rounded-xl font-semibold text-sm"
        style={{ background: primary, color: "#fff" }}>
        {loading ? "Processing…" : `Pay balance — $${balance}`}
      </button>
    </form>
  );
}

function downloadUrl(key, format, name) {
  const params = new URLSearchParams({ key, format, name: name || "image" });
  return `/api/gallery/download?${params}`;
}

function CopyLinkButton({ url }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
      className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold uppercase tracking-wider text-white border border-white/60 hover:bg-white/10 transition-colors"
    >
      {copied ? "Copied!" : "Copy Link"}
    </button>
  );
}

function CopyUrlButton({ url, label = "Copy Link" }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}
      className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors whitespace-nowrap">
      {copied ? "Copied!" : label}
    </button>
  );
}

// Open + Copy actions for an embed/tour, WITHOUT ever showing the raw URL.
function TourActions({ url, primary, openLabel = "Open Tour", copyLabel = "Copy Tour Link" }) {
  return (
    <div className="flex items-center gap-2 mt-3">
      <a href={url} target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg text-white transition-opacity hover:opacity-90"
        style={{ background: primary }}>
        {openLabel} ↗
      </a>
      <CopyUrlButton url={url} label={copyLabel} />
    </div>
  );
}

function SectionShell({ id, icon, title, count, badge, children }) {
  return (
    <section id={id} className="bg-white border border-gray-200 rounded-2xl overflow-hidden scroll-mt-24">
      <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2.5">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 bg-gray-100 text-gray-500">{icon}</span>
        <h2 className="font-semibold text-gray-900">{title}</h2>
        {count != null && (
          <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full font-medium">{count}</span>
        )}
        {badge && <span className="ml-auto">{badge}</span>}
      </div>
      {children}
    </section>
  );
}

const lockBadge = (
  <span className="text-xs text-amber-600 bg-amber-50 border border-amber-100 px-2 py-0.5 rounded-full flex items-center gap-1">
    <svg width="10" height="10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" /></svg>
    After payment
  </span>
);

// ── Nav icons ────────────────────────────────────────────────────────────────
const NAV_ICONS = {
  all:        <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />,
  photos:     <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />,
  videos:     <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />,
  "3d":       <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" />,
  floorplans: <path strokeLinecap="round" strokeLinejoin="round" d="M4 5a1 1 0 011-1h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm6 0v7m0 0H4m6 0h5m-5 8v-4m0 0h5" />,
  documents:  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />,
};
const navIcon = (id, size = 18) => (
  <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">{NAV_ICONS[id]}</svg>
);

export default function GalleryClient({ gallery, booking, tenant, slug, token }) {
  const [unlocked,        setUnlocked]        = useState(gallery.unlocked);
  const [clientSecret,    setClientSecret]    = useState(null);
  const [loadingPay,      setLoadingPay]      = useState(false);
  const [tipCents,        setTipCents]        = useState(0);
  const [paymentsDisabled, setPaymentsDisabled] = useState(false);
  const [payMsg,          setPayMsg]          = useState("");
  const [lightboxIdx,     setLightboxIdx]     = useState(null);
  const [isAgentSignedIn, setIsAgentSignedIn] = useState(false);
  const [agentCheckDone,  setAgentCheckDone]  = useState(false);
  const [activeTab,       setActiveTab]       = useState("all");
  const [videoModal,      setVideoModal]      = useState(null);
  const [photoCat,        setPhotoCat]        = useState("__all__");

  useEffect(() => {
    fetch(`/api/${slug}/agent/session`)
      .then(r => r.json())
      .then(d => { setIsAgentSignedIn(!!d.agent); setAgentCheckDone(true); })
      .catch(() => setAgentCheckDone(true));
  }, [slug]);

  // Block right-click on the entire page before payment
  useEffect(() => {
    if (!unlocked) {
      const prevent = (e) => e.preventDefault();
      document.addEventListener("contextmenu", prevent);
      return () => document.removeEventListener("contextmenu", prevent);
    }
  }, [unlocked]);

  const primary = tenant.branding?.primaryColor || "#3486cf";
  const accent  = tenant.branding?.accentColor  || "#c9a96e";
  const name    = tenant.branding?.businessName || tenant.businessName;

  const requireAgentPortal = !!tenant.bookingConfig?.requireAgentPortal;
  const balanceDue         = (booking?.remainingBalance ?? 0) > 0;
  // The `unlocked` flag is authoritative: it's set either by a full online
  // payment (balance → 0) or by the studio's deliberate "Unlock" toggle (e.g.
  // the client paid offline, or is being comped). Once unlocked, downloads are
  // truly enabled regardless of any remaining balance still on the books — a
  // deliberate unlock must not be silently re-locked by an unpaid balance.
  const canDownload        = unlocked && (!requireAgentPortal || isAgentSignedIn);
  // Photos are watermarked + save-protected only while the gallery is still
  // locked (pre-payment/pre-unlock preview).
  const previewLocked      = !unlocked;
  // The balance pay-gate only blocks access while the gallery is NOT yet
  // unlocked. After an unlock it disappears (nothing left to gate).
  const mustPayToAccess    = balanceDue && !unlocked;
  // Wait for the session check before showing the callout — avoids a flash for signed-in agents.
  const showSignupCallout  = agentCheckDone && !isAgentSignedIn;

  const allMedia  = (gallery.media || []).filter((m) => !m.hidden);
  // Detect videos by MIME OR extension (uploads may have a missing/generic type).
  const isVideoMedia = (m) =>
    m.fileType?.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v|avi|mkv|mpg|mpeg)$/i.test(m.fileName || m.key || "");
  const images    = allMedia.filter((m) => !isVideoMedia(m));
  const videos    = allMedia.filter((m) =>  isVideoMedia(m));

  // Group photos into their category folders (shown to clients even before
  // payment) while preserving each photo's global index for the lightbox.
  const photoGroups = (() => {
    const catMap   = gallery.categories || {};
    // Firestore returns map keys lexicographically, so honor the saved
    // categoryOrder when present to preserve the studio's intended folder order.
    const savedOrder = Array.isArray(gallery.categoryOrder) ? gallery.categoryOrder.filter((c) => c in catMap) : [];
    const catOrder = savedOrder.length
      ? [...savedOrder, ...Object.keys(catMap).filter((c) => !savedOrder.includes(c))]
      : Object.keys(catMap);
    const keyToCat = {};
    catOrder.forEach((c) => (catMap[c] || []).forEach((k) => { keyToCat[k] = c; }));
    const byName = new Map();
    images.forEach((m, gi) => {
      const nm = (m.key && keyToCat[m.key]) || "";
      if (!byName.has(nm)) byName.set(nm, []);
      byName.get(nm).push({ m, gi });
    });
    return Array.from(byName.entries())
      .map(([nm, items]) => ({ name: nm, items }))
      .sort((a, b) => {
        const ai = a.name ? catOrder.indexOf(a.name) : 9999;
        const bi = b.name ? catOrder.indexOf(b.name) : 9999;
        return ai - bi;
      });
  })();
  const hasNamedCategories = photoGroups.some((g) => g.name);

  // ── Photo category selector (derived from the real category folders —
  // never hardcoded). Any tenant-named folder, including ones named "Altered"
  // or "Originals", surfaces here automatically; only folders that actually
  // contain client-visible photos appear. "All Photos" is the default. This is
  // deliberately separate from the main media navigation above.
  const PHOTO_ALL = "__all__";
  const PHOTO_UNCAT = "__uncat__";
  const photoCats = (() => {
    const cats = [{ key: PHOTO_ALL, label: "All Photos", count: images.length }];
    photoGroups.forEach((g) => {
      if (!g.items.length) return;
      cats.push({ key: g.name || PHOTO_UNCAT, label: g.name || "Other", count: g.items.length });
    });
    return cats;
  })();
  // Only worth showing when there is at least one real category folder.
  const showPhotoCats = hasNamedCategories && photoCats.length > 1;
  // Guard against a selected category that no longer exists.
  const activePhotoCat = photoCats.some((c) => c.key === photoCat) ? photoCat : PHOTO_ALL;
  // Items (each carrying its global index for the lightbox) for the active
  // category — order and altered/original folder relationships preserved.
  const activePhotoItems = (() => {
    if (activePhotoCat === PHOTO_ALL) return images.map((m, i) => ({ m, gi: i }));
    const g = photoGroups.find((gr) => (gr.name || PHOTO_UNCAT) === activePhotoCat);
    return g ? g.items : images.map((m, i) => ({ m, gi: i }));
  })();
  const activePhotoLabel = (photoCats.find((c) => c.key === activePhotoCat) || photoCats[0])?.label || "All Photos";

  const balance   = booking?.remainingBalance ?? 0;
  const address   = booking?.fullAddress || booking?.address || "Property";
  // Cover = the studio's explicit pick (coverKey) when it's a visible photo,
  // else the first photo. `images` already excludes hidden + videos, so a hidden
  // photo can never become the public cover.
  const coverImg  = ((gallery.coverKey && images.find((m) => m.key === gallery.coverKey)) || images[0])?.url || null;
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [dlStatus, setDlStatus] = useState(null); // null | "preparing" | "ready" | "failed"
  const [dlDetail, setDlDetail] = useState(""); // human-readable progress while preparing

  function triggerDownload(url, name) {
    const a = document.createElement("a");
    a.href = url; if (name) a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  async function downloadEverything() {
    setDownloadingAll(true);
    setDlStatus("preparing");
    // One button, one ZIP. The complete package (full-res photos, MLS photos,
    // FULL-RESOLUTION videos, floor plans, documents, links) is built in the
    // background on Cloudflare and stored in R2. We ask for it and, if it isn't
    // ready yet (first download of a large listing), poll until it is, then
    // download it straight from R2. Everything below is invisible to the agent.
    try {
      // Up to ~10 min of polling covers a first-time build of a very large
      // listing (hundreds of photos + many large videos). Subsequent downloads
      // return ready immediately.
      let data = null;
      for (let tries = 0; tries < 120; tries++) {
        const res = await fetch(`/api/gallery/zip-url?token=${token}`);
        data = await res.json().catch(() => ({}));
        if (data.ready && data.url) {
          setDlStatus("ready");
          setDlDetail("");
          triggerDownload(data.url, "");
          return;
        }
        if (!data.building) break; // not building and not ready → fall back
        // The agent never needs to know about web-ready photos, queues, or ZIPs.
        // One calm, honest message while the package finishes — no fake percentage.
        setDlDetail("Your files are being packaged. This may take a few minutes for large deliveries.");
        await new Promise((r) => setTimeout(r, 5000));
      }

      // Fallback so the button never dead-ends (e.g. the ZIP worker is
      // temporarily unavailable): the legacy on-demand streamed package.
      setDlStatus("fallback");
      triggerDownload(`/api/gallery/download-zip?token=${token}&slug=${slug}&format=web&extras=true`, "");
    } catch {
      setDlStatus("fallback");
      try { triggerDownload(`/api/gallery/download-zip?token=${token}&slug=${slug}&format=web&extras=true`, ""); } catch {}
    } finally {
      setDownloadingAll(false);
    }
  }

  async function startBalancePayment() {
    setLoadingPay(true);
    try {
      const res = await fetch(`/api/${slug}/payment/create-balance-intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: gallery.bookingId, galleryToken: token, tipCents }),
      });
      const data = await res.json();
      if (data.clientSecret) setClientSecret(data.clientSecret);
      else if (data.code === "TENANT_PAYMENT_SETUP_INCOMPLETE") {
        // Studio can't accept online payments — block further attempts.
        setPaymentsDisabled(true);
        setPayMsg(data.error);
      }
      else setPayMsg(data.error || "Could not start payment.");
    } catch { setPayMsg("Something went wrong."); }
    finally { setLoadingPay(false); }
  }

  function handlePaySuccess(paymentIntentId) {
    setUnlocked(true);
    setClientSecret(null);
    setPayMsg("Payment successful! Downloads unlocked.");
    // Immediately confirm server-side so booking is marked paid without
    // waiting for the Stripe webhook (belt-and-suspenders).
    if (paymentIntentId && gallery.bookingId) {
      fetch("/api/bookings/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: gallery.bookingId, paymentIntentId, slug }),
      }).catch(() => {});
    }
    setTimeout(() => window.location.reload(), 3000);
  }

  const matterportUrl  = !gallery.matterportHidden ? (gallery.matterportUrl || null) : null;
  const cubeCasaUrl    = gallery.cubeCasaUrl || null;
  const videoUrl       = !gallery.videoUrlHidden   ? (gallery.videoUrl      || null) : null;
  const virtualLinks   = (gallery.virtualLinks  || []).filter((l) => !l.hidden);
  const floorPlans     = (gallery.floorPlans    || []).filter((fp) => !fp.hidden);
  const attachedFiles  = (gallery.attachedFiles || []).filter((f) => !f.hidden);
  const has3D          = !!(matterportUrl || cubeCasaUrl || virtualLinks.length > 0);
  const hasExtras      = has3D || floorPlans.length > 0 || attachedFiles.length > 0;
  const hasVideos      = videos.length > 0 || !!videoUrl;

  // Marketing materials require the balance to be FULLY paid, not just an
  // unlocked/delivered gallery.
  const marketingReady   = unlocked && balance <= 0 && !!booking?.propertyWebsite?.published;
  const showBrochure     = marketingReady;
  const showWebsite      = marketingReady && gallery.showPropertyWebsiteLink !== false;
  const hasMarketing     = showBrochure || showWebsite;
  // Show the "unlocks after payment" marketing note only when there IS a site
  // but the balance still gates it.
  const marketingLockedNote = unlocked && balance > 0 && !!booking?.propertyWebsite?.published;

  // Convert YouTube/Vimeo watch URLs to embeddable URLs
  function toEmbedUrl(url) {
    if (!url) return null;
    const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\s]+)/);
    if (yt) return `https://www.youtube.com/embed/${yt[1]}`;
    const vi = url.match(/vimeo\.com\/(\d+)/);
    if (vi) return `https://player.vimeo.com/video/${vi[1]}`;
    return url;
  }

  function fileDownloadUrl(key, name) {
    if (!key) return null;
    return `/api/gallery/download?${new URLSearchParams({ key, format: "raw", name: name || "file" })}`;
  }

  // ── Media navigation (compact sticky bar) ──────────────────────────────────
  const videoCount = videos.length + (videoUrl ? 1 : 0);
  const navTabs = [
    { id: "all",        label: "All",         count: null,              show: images.length > 0 || hasVideos || hasExtras },
    { id: "photos",     label: "Photos",      count: images.length,     show: images.length > 0 },
    { id: "videos",     label: "Videos",      count: videoCount,        show: hasVideos },
    { id: "3d",         label: "3D Tours",    count: null,              show: has3D },
    { id: "floorplans", label: "Floor Plans", count: floorPlans.length, show: floorPlans.length > 0 },
    { id: "documents",  label: "Documents",   count: attachedFiles.length, show: attachedFiles.length > 0 },
  ].filter((t) => t.show);
  const showSection = (id) => activeTab === "all" || activeTab === id;

  // ── Shared photo tile (identical behavior in All preview + Photos tab) ──────
  const PHOTO_PREVIEW_LIMIT = 8;
  const photoTile = (m, i) => (
    <div key={i} className="group relative rounded-xl overflow-hidden bg-gray-100 aspect-[4/3] cursor-pointer"
      onClick={() => setLightboxIdx(i)}>
      {!previewLocked ? (
        <img src={m.url} alt={m.fileName || `Photo ${i + 1}`} draggable={false}
          loading={i < 12 ? "eager" : "lazy"} decoding="async"
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 select-none" />
      ) : (
        // Locked: the preview endpoint returns a watermarked, downscaled
        // derivative, so an <img> is safe (save only grabs the preview).
        <img src={m.key ? `/api/gallery/preview-image?token=${token}&key=${encodeURIComponent(m.key)}` : m.url}
          alt={m.fileName || `Photo ${i + 1}`} draggable={false}
          loading={i < 12 ? "eager" : "lazy"} decoding="async"
          onContextMenu={(e) => e.preventDefault()}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 select-none"
          style={{ pointerEvents: "none", WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }} />
      )}

      {previewLocked && (
        <div className="absolute inset-0 pointer-events-none select-none overflow-hidden"
          style={{ userSelect: "none", WebkitUserSelect: "none" }}>
          {Array.from({ length: 5 }).map((_, row) =>
            Array.from({ length: 3 }).map((_, col) => (
              <span key={`${row}-${col}`}
                className="absolute text-white/[0.18] font-bold uppercase tracking-widest pointer-events-none select-none"
                style={{ fontSize: "9px", top: `${row * 22 + 8}%`, left: `${col * 38 - 8}%`,
                  transform: "rotate(-30deg)", whiteSpace: "nowrap", letterSpacing: "0.2em",
                  textShadow: "0 1px 2px rgba(0,0,0,0.35)" }}>
                PREVIEW ONLY
              </span>
            ))
          )}
          <div className="absolute inset-0 bg-black/[0.04]" />
        </div>
      )}

      {/* Per-photo download only when truly downloadable. Restriction prompts
          live at the section/panel level, not repeated on every tile. */}
      {canDownload && m.key && (
        <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-2 p-2">
          <p className="text-white text-[11px] font-medium text-center truncate w-full px-2">{m.fileName}</p>
          <div className="flex gap-1.5">
            <a href={downloadUrl(m.key, "print", m.fileName)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide text-white bg-[#3486cf]"
              download onClick={(e) => e.stopPropagation()}>Print</a>
            <a href={downloadUrl(m.key, "web", m.fileName)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide text-white bg-[#c4974a]"
              download onClick={(e) => e.stopPropagation()}>Web</a>
          </div>
        </div>
      )}
    </div>
  );

  // ── Photo category selector + bulk-download scope ───────────────────────────
  // Rendered at the top of the Photos section body (beneath the heading) in
  // BOTH the All view and the dedicated Photos tab. On mobile the selector sits
  // above the bulk download buttons. A responsive, horizontally-scrollable chip
  // row keeps numerous custom categories from overflowing the page or stacking
  // into excessive vertical space. Styled distinctly from the media nav.
  const photoCategoryControls = (
    <>
      {showPhotoCats && (
        <div className="mb-3 -mx-1 px-1 flex items-center gap-1.5 overflow-x-auto pb-1"
          style={{ scrollbarWidth: "thin", WebkitOverflowScrolling: "touch" }}
          role="tablist" aria-label="Photo categories">
          {photoCats.map((c) => {
            const active = c.key === activePhotoCat;
            return (
              <button key={c.key} type="button" role="tab" aria-selected={active}
                onClick={() => setPhotoCat(c.key)}
                className="flex-shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap"
                style={active
                  ? { background: primary, color: "#fff", borderColor: primary }
                  : { background: "#fff", color: "#4b5563", borderColor: "#e5e7eb" }}>
                <span>{c.label}</span>
                <span className="text-[10px] font-bold px-1.5 rounded-full"
                  style={active ? { background: "rgba(255,255,255,0.25)", color: "#fff" } : { background: "#f3f4f6", color: "#9ca3af" }}>
                  {c.count}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {canDownload && (
        <div className="mb-3 flex items-center gap-2 flex-wrap">
          <span className="text-xs font-medium text-gray-500 flex-shrink-0">Download all {images.length} photos:</span>
          <a href={`/api/gallery/download-zip?token=${token}&slug=${slug}&format=print`} download
            className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors">↓ Print Res</a>
          <a href={`/api/gallery/download-zip?token=${token}&slug=${slug}&format=web`} download
            className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90" style={{ background: primary }}>↓ Web / MLS</a>
        </div>
      )}
    </>
  );

  // ── Video card (thumbnail → opens player modal) ─────────────────────────────
  const fmtDuration = (s) => {
    if (typeof s !== "number" || !isFinite(s)) return null;
    const m = Math.floor(s / 60); const ss = Math.round(s % 60);
    return `${m}:${String(ss).padStart(2, "0")}`;
  };
  const videoBrandTag = (v) => {
    const n = (v.fileName || "").toLowerCase();
    if (v.branded === false || n.includes("unbranded")) return "Unbranded";
    if (v.branded === true  || /\bbranded\b/.test(n))    return "Branded";
    return null;
  };
  const videoOrientation = (v) => {
    if (v.width && v.height) return v.height > v.width ? "Vertical" : "Horizontal";
    return null;
  };

  function VideoCard({ item }) {
    const isEmbed = item.type === "embed";
    const v = item.v;
    const tag = !isEmbed ? videoBrandTag(v) : null;
    const dur = !isEmbed ? fmtDuration(v.duration) : null;
    const orient = !isEmbed ? videoOrientation(v) : null;
    const title = isEmbed ? "Video Tour" : (v.fileName || "Video");
    return (
      <div className="rounded-xl overflow-hidden border border-gray-100 bg-white">
        <button type="button" onClick={() => setVideoModal(item)}
          className="relative block w-full aspect-video bg-gray-900 group text-left">
          {isEmbed ? (
            <div className="w-full h-full flex items-center justify-center"
              style={{ background: "linear-gradient(135deg,#1f2937,#0f172a)" }} />
          ) : (
            // The file itself renders its first frame as a lightweight poster.
            <video src={v.webVideoUrl || v.url} className="w-full h-full object-cover pointer-events-none"
              preload="metadata" muted playsInline tabIndex={-1} />
          )}
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="w-12 h-12 rounded-full flex items-center justify-center transition-transform group-hover:scale-110"
              style={{ background: "rgba(255,255,255,0.92)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill={primary}><path d="M8 5v14l11-7z" /></svg>
            </span>
          </div>
          {name && (
            <span className="absolute top-2 left-3 pointer-events-none select-none text-white/30 text-[11px] font-semibold tracking-wide"
              style={{ textShadow: "0 1px 2px rgba(0,0,0,0.45)" }}>{name}</span>
          )}
          {!previewLocked ? null : (
            <span className="absolute top-2 right-2 text-[10px] font-bold uppercase tracking-wider text-white bg-amber-500 px-2 py-0.5 rounded">Preview</span>
          )}
          {dur && (
            <span className="absolute bottom-2 right-2 text-[11px] font-semibold text-white bg-black/60 px-1.5 py-0.5 rounded tabular-nums">{dur}</span>
          )}
        </button>
        <div className="px-3.5 py-2.5 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-gray-900 truncate">{title}</p>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              {tag && <span className="text-[10px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">{tag}</span>}
              {orient && <span className="text-[10px] text-gray-400">{orient}</span>}
            </div>
          </div>
          {!isEmbed && canDownload && v.key && (
            <a href={`/api/gallery/video-download?token=${gallery.accessToken}&key=${encodeURIComponent(v.key)}&name=${encodeURIComponent(v.fileName || "video.mp4")}`}
              onClick={(e) => e.stopPropagation()}
              className="flex-shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90"
              style={{ background: primary }}>
              ↓ Download
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f8fa]">

      {/* ── Property header / cinematic cover ────────────────────────────── */}
      <div className="relative h-72 md:h-[26rem] bg-gray-900 overflow-hidden">
        {coverImg && (
          <img src={coverImg} alt={address}
            className="absolute inset-0 w-full h-full object-cover opacity-70" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/30" />
        <div className="absolute top-4 left-5 right-5 flex items-center justify-between gap-3">
          <span className="font-display text-white text-base tracking-widest drop-shadow opacity-90 truncate">
            {name?.toUpperCase()}
          </span>
          <div className="flex items-center gap-2 flex-shrink-0">
            {agentCheckDone && isAgentSignedIn ? (
              <a href={`/${slug}/agent`}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white border border-white/40 hover:bg-white/10 transition-colors">
                <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                <span className="hidden sm:inline">My Portal</span>
              </a>
            ) : (
              <a href={`/${slug}/agent/login?returnTo=/${slug}/gallery/${token}`}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white border border-white/40 hover:bg-white/10 transition-colors">
                <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                <span className="hidden sm:inline">Agent Sign In</span>
                <span className="sm:hidden">Sign In</span>
              </a>
            )}
            {gallery.agentCanShare !== false && (
              <CopyLinkButton url={`${getAppUrl()}/${slug}/gallery/${token}`} />
            )}
          </div>
        </div>
        <div className="absolute bottom-6 left-5 right-5">
          <h1 className="font-display text-white text-2xl md:text-4xl drop-shadow mb-2">{address}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {images.length > 0 && <span className="text-white/75 text-sm">{images.length} Photos</span>}
            {hasVideos && <span className="text-white/40 text-sm">·</span>}
            {hasVideos && <span className="text-white/75 text-sm">Video Tour</span>}
            {has3D && <span className="text-white/40 text-sm">·</span>}
            {has3D && <span className="text-white/75 text-sm">3D Tour</span>}
            {floorPlans.length > 0 && <span className="text-white/40 text-sm">·</span>}
            {floorPlans.length > 0 && <span className="text-white/75 text-sm">{floorPlans.length} Floor Plan{floorPlans.length !== 1 ? "s" : ""}</span>}
            {attachedFiles.length > 0 && <span className="text-white/40 text-sm">·</span>}
            {attachedFiles.length > 0 && <span className="text-white/75 text-sm">{attachedFiles.length} Document{attachedFiles.length !== 1 ? "s" : ""}</span>}
          </div>
        </div>
      </div>

      {/* ── MLS syndication bar ──────────────────────────────────────────── */}
      {booking?.propertyWebsite?.mlsSyndication && (
        <div className="bg-white border-b border-gray-200">
          <div className="max-w-6xl mx-auto px-5 py-2.5 flex items-center gap-3 overflow-x-auto">
            <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">View on</span>
            {[
              { label: "Zillow",       url: booking.propertyWebsite.zillowUrl   || (gallery.bookingAddress ? `https://www.zillow.com/homes/${encodeURIComponent(gallery.bookingAddress)}_rb/` : null) },
              { label: "Redfin",       url: booking.propertyWebsite.redfinUrl   || (gallery.bookingAddress ? `https://www.redfin.com/query/${encodeURIComponent(gallery.bookingAddress).replace(/%20/g, "+")}` : null) },
              { label: "Realtor.com",  url: booking.propertyWebsite.realtorUrl  || (gallery.bookingAddress ? `https://www.realtor.com/realestateandhomes-search/${encodeURIComponent(gallery.bookingAddress).replace(/%20/g, "-")}` : null) },
            ].filter((l) => l.url).map((l) => (
              <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer"
                className="flex-shrink-0 text-xs font-medium text-[#3486cf] border border-[#3486cf]/20 px-3 py-1 rounded-full hover:bg-[#3486cf]/5 transition-colors">
                {l.label} ↗
              </a>
            ))}
            {gallery.mlsUrl && (
              <a href={gallery.mlsUrl} target="_blank" rel="noopener noreferrer"
                className="flex-shrink-0 text-xs font-semibold text-white bg-[#3486cf] px-3 py-1 rounded-full hover:bg-[#3486cf]/90 transition-colors">
                MLS Listing ↗
              </a>
            )}
          </div>
        </div>
      )}

      <main className="max-w-6xl mx-auto px-4 md:px-6 py-6 md:py-8 space-y-5">

        {/* ── Payment & download panel (one dynamic card) ─────────────────── */}
        {(() => {
          // UNLOCKED + downloadable → ready to download.
          if (unlocked && canDownload) {
            return (
              <div className="bg-white border border-gray-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 bg-green-100">
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="#16a34a" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                    </span>
                    <p className="font-semibold text-gray-900">Your media is ready to download.</p>
                  </div>
                  <p className="text-sm text-gray-500">
                    {balance <= 0 ? "Payment complete." : "Access unlocked."} Download the full package below, or grab individual photos, videos, floor plans, and documents from each section. Large videos may download separately to keep delivery fast.
                  </p>
                  {payMsg && <p className="text-sm text-green-600 mt-2">{payMsg}</p>}
                </div>
                <div className="flex-shrink-0 flex flex-col items-start sm:items-end gap-1">
                  <button onClick={downloadEverything} disabled={downloadingAll}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-60"
                    style={{ background: primary }}>
                    {downloadingAll
                      ? (dlStatus === "preparing" ? "Preparing your download…" : "Starting downloads…")
                      : "↓ Download All Media"}
                  </button>
                  {dlStatus === "preparing" && (
                    <span className="text-xs text-gray-500 max-w-[16rem] sm:text-right">
                      {dlDetail || "Your files are being packaged. This may take a few minutes for large deliveries."}
                    </span>
                  )}
                  {dlStatus === "ready" && <span className="text-xs text-green-600">Your download is ready.</span>}
                  {dlStatus === "fallback" && (
                    <span className="text-xs text-gray-500 max-w-[16rem] sm:text-right">
                      Starting your downloads now. Your browser may ask permission to download multiple files.
                    </span>
                  )}
                </div>
              </div>
            );
          }

          // UNLOCKED but agent-portal sign-in is required to download.
          if (unlocked && !canDownload) {
            return (
              <div className="bg-white border border-gray-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">Your media is ready to download.</p>
                  <p className="text-sm text-gray-500 mt-0.5">Sign in to your free agent account to download the full-resolution files for this listing.</p>
                  {payMsg && <p className="text-sm text-green-600 mt-2">{payMsg}</p>}
                </div>
                <a href={`/${slug}/agent/login?returnTo=/${slug}/gallery/${token}`}
                  className="flex-shrink-0 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white whitespace-nowrap transition-opacity hover:opacity-90"
                  style={{ background: primary }}>
                  Sign in to download →
                </a>
              </div>
            );
          }

          // LOCKED + balance due → payment gate.
          if (mustPayToAccess) {
            return (
              <div className="bg-white border border-gray-200 rounded-2xl p-5 md:p-6">
                <div className="flex flex-col md:flex-row md:items-center gap-4 justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 text-lg">Your media is ready!</p>
                    <p className="text-sm text-gray-500 mt-1 max-w-xl">
                      You can preview your photos below. To download the full-resolution files, please settle your remaining balance of <strong className="text-gray-900">${balance}</strong>.
                    </p>
                    {payMsg && <p className="text-sm mt-2 text-blue-600">{payMsg}</p>}
                  </div>
                  {!clientSecret && !paymentsDisabled && (
                    <button onClick={startBalancePayment} disabled={loadingPay}
                      className="flex-shrink-0 inline-flex items-center gap-2 px-6 py-3 rounded-xl font-semibold text-sm text-white transition-opacity hover:opacity-90"
                      style={{ background: primary }}>
                      <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                      {loadingPay ? "Loading…" : `Pay & Unlock Media — $${(balance + tipCents / 100).toFixed(2)}`}
                    </button>
                  )}
                </div>
                {!clientSecret && !paymentsDisabled && (
                  <GalleryTipPicker balance={balance} tipCents={tipCents} setTipCents={setTipCents} primary={primary} />
                )}
                {paymentsDisabled && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mt-4">
                    <p className="text-xs text-amber-700">
                      This studio is temporarily unable to accept online payments. Please contact the studio directly to pay your balance.
                    </p>
                  </div>
                )}
                {clientSecret && (
                  <div className="mt-5 max-w-lg">
                    <Elements stripe={stripePromise} options={{ clientSecret,
                      appearance: { theme: "stripe", variables: { colorPrimary: primary } } }}>
                      <BalanceForm clientSecret={clientSecret} balance={(balance + tipCents / 100).toFixed(2)}
                        onSuccess={handlePaySuccess} primary={primary} />
                    </Elements>
                  </div>
                )}
              </div>
            );
          }

          // LOCKED, no balance due → manual lock / still being prepared (preview).
          return (
            <div className="bg-white border border-gray-200 rounded-2xl p-5 flex items-start gap-3">
              <span className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 bg-amber-50">
                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#d97706" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
              </span>
              <div>
                <p className="font-semibold text-gray-900">You&apos;re viewing a preview</p>
                <p className="text-sm text-gray-500 mt-0.5">Downloads aren&apos;t available yet. {payMsg || "Please contact the studio if you have any questions."}</p>
              </div>
            </div>
          );
        })()}

        {/* ── Media navigation ────────────────────────────────────────────── */}
        {navTabs.length > 1 && (
          <nav className="sticky top-0 z-30 -mx-4 md:mx-0 px-4 md:px-0 py-2 bg-[#f7f8fa]/90 backdrop-blur">
            <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:gap-1 sm:p-1 sm:bg-white sm:border sm:border-gray-200 sm:rounded-xl">
              {navTabs.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button key={t.id} type="button" onClick={() => setActiveTab(t.id)}
                    className="min-h-[52px] sm:min-h-0 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 px-2 sm:px-3.5 py-2 rounded-lg border sm:border-0 transition-colors sm:flex-1 min-w-0"
                    style={active
                      ? { background: primary + "14", color: primary, borderColor: primary + "40" }
                      : { background: "#fff", color: "#6b7280", borderColor: "#e5e7eb" }}>
                    {navIcon(t.id)}
                    <span className="text-[11px] sm:text-sm font-medium leading-tight sm:truncate">{t.label}</span>
                    {t.count != null && t.count > 0 && (
                      <span className="text-[10px] sm:text-xs font-semibold px-1.5 rounded-full"
                        style={active ? { background: primary + "22", color: primary } : { background: "#f3f4f6", color: "#9ca3af" }}>
                        {t.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {/* ── Photos ──────────────────────────────────────────────────────── */}
        {showSection("photos") && (
          images.length === 0 ? (
            activeTab === "photos" && (
              <div className="bg-white border border-gray-200 rounded-2xl text-center py-16 text-gray-400">
                <p className="text-4xl mb-3">📷</p>
                <p className="text-sm">Your gallery is being prepared. Check back soon.</p>
              </div>
            )
          ) : (
            <SectionShell id="sec-photos" icon={navIcon("photos", 16)} title="Photos" count={images.length}
              badge={previewLocked ? lockBadge : null}>
              <div className="p-3">
                {/* Category selector + bulk-download scope (both views, selector above downloads) */}
                {photoCategoryControls}

                {activeTab === "all" ? (
                  // Limited preview in the All view — scoped to the active category.
                  <>
                    <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-2">
                      {activePhotoItems.slice(0, PHOTO_PREVIEW_LIMIT).map(({ m, gi }) => photoTile(m, gi))}
                    </div>
                    {activePhotoItems.length > PHOTO_PREVIEW_LIMIT && (
                      <div className="mt-4 text-center">
                        <button type="button" onClick={() => setActiveTab("photos")}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold border transition-colors"
                          style={{ color: primary, borderColor: primary + "40", background: primary + "0a" }}>
                          View All {activePhotoItems.length} {activePhotoCat === PHOTO_ALL ? "Photos" : `${activePhotoLabel} Photos`} →
                        </button>
                      </div>
                    )}
                  </>
                ) : activePhotoCat === PHOTO_ALL ? (
                  // Full collection, grouped by custom category folders.
                  photoGroups.map((group) => (
                    <div key={group.name || "_"} className={hasNamedCategories ? "mb-5" : ""}>
                      {hasNamedCategories && (
                        <p className="text-sm font-semibold text-gray-700 mb-2 px-1">
                          {group.name || "Other"}
                          <span className="text-xs font-normal text-gray-400 ml-2">{group.items.length}</span>
                        </p>
                      )}
                      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-2">
                        {group.items.map(({ m, gi }) => photoTile(m, gi))}
                      </div>
                    </div>
                  ))
                ) : (
                  // A single selected category.
                  <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-2">
                    {activePhotoItems.map(({ m, gi }) => photoTile(m, gi))}
                  </div>
                )}
              </div>
            </SectionShell>
          )
        )}

        {/* ── Videos ──────────────────────────────────────────────────────── */}
        {showSection("videos") && hasVideos && (
          <SectionShell id="sec-video" icon={navIcon("videos", 16)} title="Videos" count={videoCount}
            badge={previewLocked ? lockBadge : null}>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {videoUrl && <VideoCard item={{ type: "embed", url: toEmbedUrl(videoUrl) }} />}
              {videos.map((v, i) => <VideoCard key={i} item={{ type: "file", v }} />)}
            </div>
          </SectionShell>
        )}

        {/* ── 3D Tours ────────────────────────────────────────────────────── */}
        {showSection("3d") && has3D && (
          <SectionShell id="sec-3d" icon={navIcon("3d", 16)} title="3D Tours"
            badge={previewLocked ? lockBadge : null}>
            <div className="p-4 space-y-4">
              {matterportUrl && (
                <div>
                  <div className="rounded-xl overflow-hidden bg-gray-900" style={{ aspectRatio: "16/9" }}>
                    <iframe src={matterportUrl} title="3D Interactive Tour"
                      allow="xr-spatial-tracking" allowFullScreen className="w-full h-full" style={{ minHeight: 320 }} />
                  </div>
                  {unlocked && <TourActions url={matterportUrl} primary={primary} openLabel="Open Tour" copyLabel="Copy Tour Link" />}
                </div>
              )}
              {cubeCasaUrl && (
                <div>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Floor Plan · Cubo Casa</p>
                  <div className="rounded-xl overflow-hidden bg-gray-900" style={{ aspectRatio: "16/9" }}>
                    <iframe src={cubeCasaUrl} title="Cubo Casa Floor Plan"
                      allow="xr-spatial-tracking" allowFullScreen className="w-full h-full" style={{ minHeight: 320 }} />
                  </div>
                  {unlocked && <TourActions url={cubeCasaUrl} primary={primary} openLabel="Open Floor Plan" copyLabel="Copy Floor Plan Link" />}
                </div>
              )}
              {virtualLinks.map((l, i) => (
                <div key={i} className="flex items-center gap-3 p-4 border border-gray-100 rounded-xl bg-gray-50">
                  <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: primary + "18" }}>
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" style={{ color: primary }}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" />
                    </svg>
                  </div>
                  <span className="font-medium text-sm text-gray-900 flex-1 min-w-0 truncate">{l.label}</span>
                  {unlocked ? (
                    <div className="flex gap-2 flex-shrink-0">
                      <a href={l.url} target="_blank" rel="noopener noreferrer"
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90" style={{ background: primary }}>
                        Open ↗
                      </a>
                      <CopyUrlButton url={l.url} />
                    </div>
                  ) : (
                    <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-100 px-2 py-1 rounded-lg flex-shrink-0">
                      After payment
                    </span>
                  )}
                </div>
              ))}
            </div>
          </SectionShell>
        )}

        {/* ── Floor Plans ─────────────────────────────────────────────────── */}
        {showSection("floorplans") && floorPlans.length > 0 && (
          <SectionShell id="sec-floorplans" icon={navIcon("floorplans", 16)} title="Floor Plans" count={floorPlans.length}
            badge={previewLocked ? lockBadge : null}>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {floorPlans.map((fp, i) => {
                const viewUrl = fp.publicUrl || fp.url;
                const dlUrl   = fp.key ? fileDownloadUrl(fp.key, fp.fileName) : viewUrl;
                return (
                  <div key={i} className="border border-gray-100 rounded-xl overflow-hidden bg-gray-50/50">
                    {fp.fileType?.includes("pdf") ? (
                      <div className="flex items-center gap-3 p-4">
                        <div className="w-10 h-12 bg-red-50 border border-red-100 rounded-lg flex flex-col items-center justify-center flex-shrink-0 gap-0.5">
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-red-400">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                          </svg>
                          <span className="text-[8px] font-bold text-red-400 uppercase">PDF</span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-900 truncate">{fp.fileName}</p>
                          <p className="text-xs text-gray-400 mt-0.5">Floor Plan</p>
                        </div>
                        <div className="flex gap-2 flex-shrink-0">
                          {unlocked && viewUrl && (
                            <a href={viewUrl} target="_blank" rel="noopener noreferrer"
                              className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-white transition-colors">View</a>
                          )}
                          {unlocked && dlUrl && (
                            <a href={dlUrl} download={fp.fileName}
                              className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90" style={{ background: primary }}>↓ Download</a>
                          )}
                          {!unlocked && (
                            <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-100 px-2 py-1 rounded-lg">After payment</span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <>
                        {viewUrl && (
                          <div className="relative w-full bg-white overflow-hidden">
                            <img src={viewUrl} alt={fp.fileName} draggable={false}
                              onContextMenu={(e) => { if (!unlocked) e.preventDefault(); }}
                              className="w-full object-contain max-h-80 select-none"
                              style={!unlocked ? { pointerEvents: "none" } : {}} />
                            {!unlocked && (
                              <>
                                <div className="absolute inset-0 pointer-events-none select-none"
                                  style={{
                                    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="90"><text transform="rotate(-30 100 45)" x="10" y="52" font-family="Arial,sans-serif" font-size="15" font-weight="900" fill="rgba(0,0,0,0.35)" letter-spacing="4">PREVIEW ONLY</text></svg>')}")`,
                                    backgroundRepeat: "repeat", userSelect: "none", WebkitUserSelect: "none",
                                  }} />
                                <div className="absolute inset-0 z-10" onContextMenu={(e) => e.preventDefault()}
                                  onDragStart={(e) => e.preventDefault()} style={{ cursor: "default" }} />
                                <div className="absolute top-2 right-2 z-20 text-[10px] font-bold uppercase tracking-wider text-white bg-amber-500 px-2 py-1 rounded-lg shadow">Pay to download</div>
                              </>
                            )}
                          </div>
                        )}
                        <div className="px-4 py-3 flex items-center justify-between border-t border-gray-100 bg-white gap-2">
                          <span className="text-xs text-gray-500 truncate flex-1 min-w-0">{fp.fileName}</span>
                          {unlocked && fp.key && (
                            <div className="flex gap-1.5 flex-shrink-0">
                              <a href={downloadUrl(fp.key, "print", fp.fileName)} download
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide text-white bg-[#3486cf] transition-opacity hover:opacity-90">Print</a>
                              <a href={downloadUrl(fp.key, "web", fp.fileName)} download
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide text-white bg-[#c4974a] transition-opacity hover:opacity-90">Web</a>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </SectionShell>
        )}

        {/* ── Documents ───────────────────────────────────────────────────── */}
        {showSection("documents") && attachedFiles.length > 0 && (
          <SectionShell id="sec-documents" icon={navIcon("documents", 16)} title="Documents" count={attachedFiles.length}
            badge={previewLocked ? lockBadge : null}>
            <div className="divide-y divide-gray-50">
              {attachedFiles.map((f, i) => {
                const viewUrl = f.publicUrl || f.url;
                const dlUrl   = f.key ? fileDownloadUrl(f.key, f.fileName) : viewUrl;
                const ext     = (f.fileName?.match(/\.([^.]+)$/) || [])[1]?.toUpperCase() || "FILE";
                const isPdf   = f.fileType?.includes("pdf");
                const isImage = f.fileType?.startsWith("image/");
                return (
                  <div key={i} className="flex items-center gap-4 px-5 py-3.5">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 border ${isPdf ? "bg-red-50 border-red-100" : "bg-gray-100 border-gray-200"}`}>
                      <span className={`text-[9px] font-bold ${isPdf ? "text-red-500" : "text-gray-400"}`}>{ext}</span>
                    </div>
                    <span className="text-sm font-medium text-gray-900 flex-1 min-w-0 truncate">{f.fileName}</span>
                    <div className="flex gap-2 flex-shrink-0">
                      {unlocked && (isPdf || isImage) && viewUrl && (
                        <a href={viewUrl} target="_blank" rel="noopener noreferrer"
                          className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors">View</a>
                      )}
                      {unlocked && dlUrl && (
                        <a href={dlUrl} download={f.fileName}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90" style={{ background: primary }}>↓ Download</a>
                      )}
                      {!unlocked && (
                        <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-100 px-2 py-1 rounded-lg">After payment</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionShell>
        )}

        {/* ── Marketing Materials (All view, after Documents) ─────────────── */}
        {activeTab === "all" && (hasMarketing || marketingLockedNote) && (
          <section className="space-y-3">
            <div className="flex items-center gap-2.5 px-1">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 bg-gray-100 text-gray-500">
                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" /></svg>
              </span>
              <h2 className="font-semibold text-gray-900">Marketing Materials</h2>
            </div>

            {marketingLockedNote && !hasMarketing && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4 flex items-center gap-3">
                <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-amber-500 flex-shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
                <div>
                  <p className="font-semibold text-amber-800 text-sm">Marketing materials unlock after payment</p>
                  <p className="text-xs text-amber-700">The remaining balance of ${balance} must be settled before the brochure and listing website unlock. Contact the studio if you&apos;ve already paid.</p>
                </div>
              </div>
            )}

            {showBrochure && (
              <div className="bg-white border border-gray-200 rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: primary + "18" }}>
                    <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke={primary} strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 text-sm">Property Brochure</p>
                    <p className="text-xs text-gray-400">Download the printable listing brochure</p>
                  </div>
                </div>
                <a href={`/${slug}/property/${booking.id || gallery.bookingId}/brochure`} target="_blank" rel="noopener noreferrer"
                  className="flex-shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold border border-gray-200 text-gray-700 hover:bg-gray-50 transition-colors">
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  Download Brochure
                </a>
              </div>
            )}

            {showWebsite && (
              <div className="bg-white border border-gray-200 rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: primary + "18" }}>
                    <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke={primary} strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" /></svg>
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 text-sm">Property Website</p>
                    <p className="text-xs text-gray-400">View the single-property listing website</p>
                  </div>
                </div>
                <a href={`/${slug}/property/${booking.id || gallery.bookingId}`} target="_blank" rel="noopener noreferrer"
                  className="flex-shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90" style={{ background: primary }}>
                  View Website ↗
                </a>
              </div>
            )}
          </section>
        )}

        {/* ── Agent portal signup callout (bottom, optional upsell) ───────── */}
        {showSignupCallout && activeTab === "all" && (
          requireAgentPortal ? (
            <div className="rounded-2xl border border-gray-200 bg-white px-5 py-5 text-center">
              <p className="font-semibold text-gray-900 mb-1">Ready to download?</p>
              <p className="text-sm text-gray-500 mb-4">
                Create your free agent account to download full-resolution files for this listing.
              </p>
              <a href={`/${slug}/agent/register?returnTo=/${slug}/gallery/${token}`}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
                style={{ background: primary }}>
                Create Account →
              </a>
              <p className="text-xs text-gray-400 mt-3">
                Already have an account?{" "}
                <a href={`/${slug}/agent/login?returnTo=/${slug}/gallery/${token}`} className="hover:underline" style={{ color: primary }}>Sign in</a>
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-gray-200 bg-white px-5 py-6">
              <p className="font-semibold text-gray-900 mb-1 text-center">Keep every shoot in one place</p>
              <p className="text-sm text-gray-500 mb-5 text-center">
                A free agent portal keeps all your listings, media, and marketing assets together — ready whenever you need them.
              </p>
              {/* Real shortcuts: each lands the agent on that feature after a quick free sign-up */}
              <div className="grid sm:grid-cols-2 gap-2.5 mb-5 max-w-xl mx-auto">
                {[
                  { label: "All your shoots & galleries", desc: "Every listing in one library", to: `/${slug}/agent/listings` },
                  { label: "Property brochures & flyers", desc: "Branded print assets per listing", to: `/${slug}/agent` },
                  { label: "Branded property websites", desc: "A shareable single-property site", to: `/${slug}/agent/listings` },
                  { label: "Downloads & revision requests", desc: "Grab files, flag edits anytime", to: `/${slug}/gallery/${token}` },
                ].map((b) => (
                  <a key={b.label} href={`/${slug}/agent/register?returnTo=${encodeURIComponent(b.to)}`}
                    className="flex items-start gap-2.5 rounded-xl border border-gray-100 bg-gray-50/60 px-3.5 py-3 text-left transition-colors hover:border-gray-200 hover:bg-gray-50">
                    <span className="mt-0.5 text-sm" style={{ color: primary }}>→</span>
                    <span>
                      <span className="block text-sm font-semibold text-gray-900">{b.label}</span>
                      <span className="block text-xs text-gray-500">{b.desc}</span>
                    </span>
                  </a>
                ))}
              </div>
              <div className="text-center">
                <a href={`/${slug}/agent/register?returnTo=/${slug}/gallery/${token}`}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
                  style={{ background: primary }}>
                  Create your free portal →
                </a>
                <p className="text-xs text-gray-400 mt-3">
                  Already have an account?{" "}
                  <a href={`/${slug}/agent/login?returnTo=/${slug}/gallery/${token}`} className="hover:underline" style={{ color: primary }}>Sign in</a>
                </p>
              </div>
            </div>
          )
        )}

      </main>

      {/* Footer */}
      <footer className="border-t border-gray-100 py-8 text-center space-y-2">
        <p className="text-xs text-gray-400">
          Delivered by <span className="font-semibold" style={{ color: primary }}>{name}</span>
        </p>
        <div className="flex items-center justify-center gap-4 text-[11px] text-gray-300">
          <a href="/legal/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-gray-500 transition-colors">Privacy Policy</a>
          <span>·</span>
          <a href="/legal/terms" target="_blank" rel="noopener noreferrer" className="hover:text-gray-500 transition-colors">Terms of Service</a>
          <span>·</span>
          <a href="/legal/sms-consent" target="_blank" rel="noopener noreferrer" className="hover:text-gray-500 transition-colors">SMS Consent</a>
        </div>
      </footer>

      {/* Lightbox */}
      {lightboxIdx !== null && (
        <GalleryLightbox
          images={images}
          startIndex={lightboxIdx}
          unlocked={!previewLocked}
          token={token}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      {/* Video player modal */}
      {videoModal && (
        <VideoPlayerModal
          item={videoModal}
          name={name}
          unlocked={unlocked}
          primary={primary}
          onClose={() => setVideoModal(null)}
        />
      )}
    </div>
  );
}
