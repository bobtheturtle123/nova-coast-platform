"use client";

import { useEffect } from "react";
import { useRouter, useParams } from "next/navigation";

// Legacy route. Property is now the first stage, rendered at the booking entry
// (/book or /book/f/<form>). Forward any bookmarked /book/property links there.
export default function LegacyPropertyRedirect() {
  const router = useRouter();
  const params = useParams();
  useEffect(() => {
    router.replace(`/${params.slug}/book`);
  }, [router, params.slug]);
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );
}
