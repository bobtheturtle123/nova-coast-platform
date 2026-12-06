"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Legacy route. "Booking Forms" is now a section of the unified Booking Setup
 * workspace. Redirect here so old bookmarks/links keep working.
 */
export default function FormsPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/dashboard/booking-setup?section=forms");
  }, [router]);

  return <div style={{ padding: 28 }}><p style={{ fontSize: 13, color: "#9CA3AF" }}>Redirecting…</p></div>;
}
