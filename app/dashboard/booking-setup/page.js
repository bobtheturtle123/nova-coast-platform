"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import ProductCatalog from "./ProductCatalog";
import BookingForms from "./BookingForms";

/**
 * Booking Setup — a single dashboard destination that consolidates the former
 * "Products" and "Booking Forms" pages into one workspace with exactly two
 * primary sections:
 *   • Product Catalog  (?section=catalog&type=packages|services|addons|retainers)
 *   • Booking Forms    (?section=forms)
 *
 * Section + product type are URL-driven so back/forward/refresh/bookmarks work.
 * Public booking URLs and embed URLs are unaffected — this only reorganizes the
 * admin surface. The old /dashboard/products and /dashboard/forms routes now
 * redirect here.
 */

const TABS = [
  { key: "catalog", label: "Product Catalog" },
  { key: "forms",   label: "Booking Forms" },
];

const PRODUCT_TYPES = ["packages", "services", "addons", "retainers"];

function BookingSetupInner() {
  const router = useRouter();
  const params = useSearchParams();

  const rawSection = params.get("section");
  const section = rawSection === "forms" ? "forms" : "catalog";

  const rawType = params.get("type");
  const type = PRODUCT_TYPES.includes(rawType) ? rawType : null; // null → ProductCatalog's own default

  function goSection(nextSection) {
    if (nextSection === section) return;
    const qs = nextSection === "catalog" ? "?section=catalog" : "?section=forms";
    router.push(`/dashboard/booking-setup${qs}`);
  }

  function goType(nextType) {
    // Keep the catalog section; swap the product type in the URL.
    router.replace(`/dashboard/booking-setup?section=catalog&type=${nextType}`);
  }

  return (
    <div style={{ padding: "24px clamp(16px, 4vw, 24px)", maxWidth: 1440, margin: "0 auto" }}>
      {/* Page heading */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 29, fontWeight: 800, lineHeight: 1.15, letterSpacing: "-0.01em", margin: 0 }}>
          Products and Forms
        </h1>
        <p style={{ fontSize: 15, color: "#6B7280", marginTop: 6 }}>
          Manage what you sell and how customers book.
        </p>
      </div>

      {/* Primary section tabs */}
      <div
        role="tablist"
        aria-label="Products and Forms sections"
        style={{ display: "flex", gap: 2, marginBottom: 24, borderBottom: "1px solid var(--border-subtle, #E9ECF0)" }}
      >
        {TABS.map((t) => {
          const selected = t.key === section;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={selected}
              onClick={() => goSection(t.key)}
              style={{
                padding: "10px 18px",
                marginBottom: -1,
                background: "transparent",
                border: "none",
                borderBottom: `2px solid ${selected ? "var(--color-primary, #3486cf)" : "transparent"}`,
                color: selected ? "var(--color-primary, #3486cf)" : "#6B7280",
                fontSize: 15,
                fontWeight: 600,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Selected workspace (render only one) */}
      {section === "catalog" ? (
        <ProductCatalog activeType={type} onTypeChange={goType} />
      ) : (
        <BookingForms />
      )}
    </div>
  );
}

export default function BookingSetupPage() {
  return (
    <Suspense fallback={<div style={{ padding: 28 }}><p style={{ fontSize: 13, color: "#9CA3AF" }}>Loading…</p></div>}>
      <BookingSetupInner />
    </Suspense>
  );
}
