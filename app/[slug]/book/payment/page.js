"use client";

import { useEffect } from "react";
import { useRouter, useParams } from "next/navigation";

// Legacy route. Payment has been merged into Checkout (Stage 4). Preserve any
// bookmarked /book/payment links by forwarding to the new checkout screen.
export default function LegacyPaymentRedirect() {
  const router = useRouter();
  const params = useParams();
  useEffect(() => {
    router.replace(`/${params.slug}/book/checkout`);
  }, [router, params.slug]);
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );
}
