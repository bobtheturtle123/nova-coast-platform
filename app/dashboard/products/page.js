"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

/**
 * Legacy route. "Products" is now the "Product Catalog" section of the unified
 * Booking Setup workspace. Redirect here so old bookmarks/links keep working.
 * Any ?type= is preserved so a deep link like /dashboard/products?type=addons
 * lands on the right catalog tab.
 */
function ProductsRedirect() {
  const router = useRouter();
  const params = useSearchParams();

  useEffect(() => {
    const type = params.get("type");
    const qs = type ? `?section=catalog&type=${type}` : "?section=catalog";
    router.replace(`/dashboard/booking-setup${qs}`);
  }, [router, params]);

  return <div style={{ padding: 28 }}><p style={{ fontSize: 13, color: "#9CA3AF" }}>Redirecting…</p></div>;
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 28 }}><p style={{ fontSize: 13, color: "#9CA3AF" }}>Redirecting…</p></div>}>
      <ProductsRedirect />
    </Suspense>
  );
}
