"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
import { BookingPreviewContext } from "@/components/booking/previewContext";
import TenantBookStep1Client from "@/app/[slug]/book/Step1Client";
import PropertyClient from "@/app/[slug]/book/PropertyClient";
import TenantSchedulePage from "@/app/[slug]/book/schedule/page";
import CheckoutClient from "@/app/[slug]/book/CheckoutClient";
import TenantConfirmationPage from "@/app/[slug]/book/confirmation/page";

// ─── Form Builder live-preview harness ───────────────────────────────────────
// Rendered inside the editor's preview iframe. It mounts the REAL customer-facing
// booking components in guarded "preview mode" (see components/booking/previewContext):
//   • navigation switches the local step instead of changing routes, and
//   • every write (booking create, Stripe intent, promo, CRM, analytics) is a no-op.
// The parent editor posts the freshly-resolved catalog (from the preview-catalog
// API, which reuses the exact server resolution) on every config change, so the
// preview reflects unsaved edits live with zero drift.
export default function BookingFormPreviewHarnessPage() {
  return (
    <Suspense fallback={null}>
      <BookingFormPreviewHarness />
    </Suspense>
  );
}

function BookingFormPreviewHarness() {
  const params = useParams();
  const slug = params.slug;
  const searchParams = useSearchParams();
  const formSlug = searchParams.get("form");

  const [catalog, setCatalog] = useState(null);
  // True once the parent editor has posted a live (possibly unsaved) catalog, so
  // the self-fetched baseline never clobbers the live edits afterward.
  const gotLiveRef = useRef(false);
  const [step, setStep] = useState("services");
  const [sample, setSample] = useState({ squareFootage: 2500, propertyType: "residential" });

  const setProperty = useBookingStore((s) => s.setProperty);

  // Receive config/step/sample from the parent editor (same-origin only).
  useEffect(() => {
    let got = false;
    function onMessage(e) {
      if (e.origin !== window.location.origin) return;
      const d = e.data;
      if (!d || d.type !== "kyoria-preview-config") return;
      got = true;
      if (d.catalog !== undefined) { setCatalog(d.catalog); gotLiveRef.current = true; }
      if (d.step) setStep(d.step);
      if (d.sample) setSample((prev) => ({ ...prev, ...d.sample }));
    }
    window.addEventListener("message", onMessage);
    // Re-announce readiness until the editor answers with a config. This defeats
    // any race where the parent isn't yet listening on our first announce (which
    // previously left the preview spinning forever).
    const announce = () => { try { window.parent?.postMessage({ type: "kyoria-preview-ready" }, window.location.origin); } catch {} };
    announce();
    const iv = setInterval(() => { if (got) clearInterval(iv); else announce(); }, 400);
    const stop = setTimeout(() => clearInterval(iv), 8000);
    return () => { window.removeEventListener("message", onMessage); clearInterval(iv); clearTimeout(stop); };
  }, []);

  // Self-sufficient baseline: fetch the public (saved) catalog for this form
  // directly so the preview ALWAYS renders, even if the parent handshake never
  // completes (auth hiccup, mount-order race, blocked postMessage). Live unsaved
  // edits from the editor still override this via postMessage; once a live config
  // has arrived we never overwrite it with the saved baseline.
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    const fs = formSlug ? `?form=${encodeURIComponent(formSlug)}` : "";
    fetch(`/api/tenant-public/${slug}/catalog${fs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && !cancelled && !gotLiveRef.current) setCatalog((prev) => (gotLiveRef.current ? prev : d)); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, formSlug]);

  // Seed the sample property so tier-based pricing resolves in the preview.
  useEffect(() => {
    setProperty({
      squareFootage: sample.squareFootage != null ? String(sample.squareFootage) : "",
      propertyType: sample.propertyType || "residential",
    });
  }, [sample, setProperty]);

  const form = catalog?.form || null;
  const tenantId = catalog?.tenantId || null;
  const tenantName = catalog?.businessName || null;

  const firstStep = form?.steps?.property !== false ? "property" : "services";

  const ctx = useMemo(() => ({
    enabled: true,
    firstStep,
    catalog,
    form,
    sample,
    goStep: setStep,
  }), [firstStep, catalog, form, sample]);

  if (!catalog) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-sm text-gray-400">
        <span className="w-5 h-5 border-2 border-gray-200 border-t-gray-400 rounded-full animate-spin mr-3" />
        Loading preview…
      </div>
    );
  }

  const commonProps = { slug, tenantId, tenantName, catalog, form };

  let body = null;
  if (step === "property")         body = <PropertyClient {...commonProps} />;
  else if (step === "services")    body = <TenantBookStep1Client {...commonProps} />;
  else if (step === "schedule")    body = <TenantSchedulePage />;
  else if (step === "checkout")    body = <CheckoutClient />;
  else if (step === "confirmation") body = <TenantConfirmationPage />;
  else                             body = <TenantBookStep1Client {...commonProps} />;

  return (
    <BookingPreviewContext.Provider value={ctx}>
      {/* A faint badge so the preview is never mistaken for the live form. */}
      <div style={{ position: "fixed", top: 8, right: 8, zIndex: 60, background: "#111827", color: "#fff", fontSize: 11, fontWeight: 600, letterSpacing: "0.04em", padding: "4px 9px", borderRadius: 999, opacity: 0.82, pointerEvents: "none" }}>
        PREVIEW
      </div>
      {body}
    </BookingPreviewContext.Provider>
  );
}
