"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

export default function TenantBookHeader({ tenant }) {
  const searchParams = useSearchParams();
  const [isEmbed, setIsEmbed] = useState(false);

  useEffect(() => {
    // Persist embed mode across booking steps via sessionStorage
    if (searchParams?.get("embed") === "1") {
      sessionStorage.setItem("sf_embed", "1");
    }
    if (sessionStorage.getItem("sf_embed") === "1") {
      setIsEmbed(true);
    }
  }, [searchParams]);

  const name    = tenant.branding?.businessName || tenant.businessName || "Your Photographer";
  const logoUrl = tenant.branding?.logoUrl;

  if (isEmbed) return null;

  return (
    <header className="bkf-header">
      <div className="bkf-header-in">
        <div className="bkf-brand">
          {logoUrl ? (
            <img src={logoUrl} alt={name} className="bkf-logo" />
          ) : (
            <span className="bkf-brand-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9l9-6 9 6v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                <path d="M9 21V12h6v9" />
              </svg>
            </span>
          )}
          <span className="bkf-brand-name">{name}</span>
        </div>
        <div className="bkf-secure">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0110 0v4"/>
          </svg>
          <span className="bkf-secure-txt">Secure checkout</span>
        </div>
      </div>
    </header>
  );
}
