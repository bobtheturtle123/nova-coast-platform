"use client";

import { useEffect } from "react";
import { useRouter, useParams } from "next/navigation";

// Legacy route. Add-ons are now selected inline on the Services stage (revealed
// after a package/service is chosen), so the standalone add-ons step is gone.
// Forward any bookmarked /book/addons links to Services.
export default function LegacyAddonsRedirect() {
  const router = useRouter();
  const params = useParams();
  useEffect(() => {
    router.replace(`/${params.slug}/book/services`);
  }, [router, params.slug]);
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );
}
