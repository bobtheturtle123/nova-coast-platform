"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { isUnlimitedTenant } from "@/lib/plans";

const PLANS = [
  {
    id:       "solo",
    name:     "Solo",
    price:    49,
    tagline:  "Solo real estate media photographers",
    features: ["1 team member", "125 listings / year"],
    featured: false,
  },
  {
    id:       "studio",
    name:     "Studio",
    price:    99,
    tagline:  "Small teams & growing media businesses",
    features: ["3 team members", "300 listings / year"],
    featured: true,
  },
  {
    id:       "pro",
    name:     "Pro",
    price:    179,
    tagline:  "Growing teams with higher volume",
    features: ["5 team members", "600 listings / year"],
    featured: false,
  },
  {
    id:       "scale",
    name:     "Scale",
    price:    349,
    tagline:  "High-volume media teams",
    features: ["10 team members", "1,000 listings / year"],
    featured: false,
  },
];

function CheckIcon() {
  return (
    <span className="w-4 h-4 rounded-full bg-blue-50 flex items-center justify-center flex-shrink-0">
      <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
        <path d="M2.5 6L5 8.5 9.5 3.5" stroke="#3486cf" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </span>
  );
}

export default function PlanSelectionPage() {
  const router       = useRouter();
  const [ready,      setReady]      = useState(false);
  const [loading,    setLoading]    = useState(null); // plan id being submitted
  const [error,      setError]      = useState("");
  const [promo,      setPromo]      = useState("");
  const [fromDemo,   setFromDemo]   = useState(false);
  const [transient,  setTransient]  = useState(false); // DB/quota outage - never show purchase UI

  const retryTimer = useRef(null);
  const retryCount = useRef(0);
  const checkRef   = useRef(null);

  // A promo code only carries over if the signup originated from the demo (the
  // demo CTA stashes it in sessionStorage). It stays fully editable/removable.
  useEffect(() => {
    try {
      const p = window.sessionStorage.getItem("ky_promo");
      if (p) { setPromo(p); setFromDemo(true); }
    } catch {}
  }, []);

  // Retry on transient failures with capped backoff. Crucially, a DB/quota
  // outage must NEVER fall through to the purchase UI for an existing customer:
  // we only show the plan cards once we POSITIVELY confirm no subscription.
  const scheduleRetry = useCallback(() => {
    setTransient(true);
    retryCount.current += 1;
    const delay = Math.min(15000, 2000 * retryCount.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      const cur = auth.currentUser;
      if (cur && checkRef.current) checkRef.current(cur);
    }, delay);
  }, []);

  const checkStatus = useCallback(async (u) => {
    let token;
    try { token = await u.getIdToken(); }
    catch { scheduleRetry(); return; }
    try {
      const res = await fetch("/api/dashboard/tenant", { headers: { Authorization: `Bearer ${token}` } });
      // Auth genuinely rejected -> back to login (enforcement preserved).
      if (res.status === 401 || res.status === 403) { router.push("/auth/login"); return; }
      // No tenant record yet -> onboarding.
      if (res.status === 404) { router.replace("/onboarding"); return; }
      // Transient server/quota failure (incl. 503 DB_UNAVAILABLE) -> retry, DO NOT show pay page.
      if (!res.ok) { scheduleRetry(); return; }
      const { tenant } = await res.json();
      // Already paid (or lifetime/unlimited account) - skip plan selection
      if (tenant?.stripeSubscriptionId || tenant?.permanentPlan || isUnlimitedTenant(tenant)) {
        router.replace(tenant?.onboardingCompleted ? "/dashboard" : "/onboarding");
        return;
      }
      // Has a Stripe customer but no subscription recorded - webhook may have been missed.
      // Try to sync from Stripe before showing the plan selection screen.
      if (tenant?.stripeCustomerId) {
        try {
          const syncRes  = await fetch("/api/billing/sync", { headers: { Authorization: `Bearer ${token}` } });
          const syncData = await syncRes.json();
          if (syncData.synced) {
            router.replace(tenant?.onboardingCompleted ? "/dashboard" : "/onboarding");
            return;
          }
        } catch {}
      }
      // Positively confirmed: authenticated, reachable, no subscription -> show plan cards.
      if (retryTimer.current) { clearTimeout(retryTimer.current); retryTimer.current = null; }
      retryCount.current = 0;
      setTransient(false);
      setReady(true);
    } catch {
      // Network error -> transient, retry (never show pay page).
      scheduleRetry();
    }
  }, [router, scheduleRetry]);

  useEffect(() => { checkRef.current = checkStatus; }, [checkStatus]);
  useEffect(() => () => { if (retryTimer.current) clearTimeout(retryTimer.current); }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) { router.push("/auth/login"); return; }
      await checkStatus(u);
    });
    return unsub;
  }, [router, checkStatus]);

  async function handleSelect(planId) {
    setLoading(planId);
    setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const promoCode = promo.trim() || undefined;
      const res   = await fetch("/api/billing/subscribe", {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ plan: planId, successPath: "/onboarding", promoCode, acceptedBilling: true }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        setError(data.error || "Could not start checkout. Please try again.");
        setLoading(null);
      }
    } catch {
      setError("Something went wrong. Please try again.");
      setLoading(null);
    }
  }

  if (transient) {
    return (
      <div className="min-h-screen bg-cream flex items-center justify-center px-6">
        <div className="max-w-sm w-full text-center bg-white border border-gray-200 rounded-2xl p-8 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 flex items-center justify-center mx-auto mb-4">
            <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="#d97706" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-2.99l-6.93-12a2 2 0 00-3.48 0l-6.93 12A2 2 0 005.07 19z" />
            </svg>
          </div>
          <h1 className="text-lg font-bold text-gray-900">We&rsquo;re having trouble connecting</h1>
          <p className="text-sm text-gray-500 mt-1 mb-5">
            Your account is fine &mdash; we just can&rsquo;t reach our servers right now. We&rsquo;re retrying automatically.
          </p>
          <div className="w-5 h-5 border-2 border-gray-200 border-t-[#3486cf] rounded-full animate-spin mx-auto mb-5" />
          <button
            onClick={() => { const cur = auth.currentUser; if (cur) checkStatus(cur); }}
            className="w-full py-2.5 text-sm rounded-xl bg-[#3486cf] text-white font-medium hover:bg-[#2d75b8] transition-colors"
          >
            Try again now
          </button>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="min-h-screen bg-cream flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream px-4 py-12">
      <div className="max-w-5xl mx-auto">

        {/* Header */}
        <div className="text-center mb-10">
          <img src="/kyoriaos-logo.png" alt="KyoriaOS" className="h-11 w-auto object-contain mx-auto mb-6" />
          <h1 className="text-3xl font-bold text-gray-900 mb-2">Choose your plan</h1>
          <p className="text-gray-500 text-sm">All plans include everything you need to run your photography business. Upgrade or downgrade anytime.</p>
        </div>

        {error && (
          <div className="max-w-md mx-auto mb-6 bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-xl text-center">
            {error}
          </div>
        )}

        {/* Promo code — pre-filled only when arriving from the demo, always editable */}
        <div className="max-w-md mx-auto mb-8">
          <label className="block text-xs font-medium text-gray-500 mb-1.5 text-center">
            Promo code {fromDemo && <span className="text-[#3486cf]">· 50% off your first month applied</span>}
          </label>
          <div className="flex items-center gap-2">
            <input
              value={promo}
              onChange={(e) => setPromo(e.target.value.toUpperCase())}
              placeholder="Enter a promo code (optional)"
              className="flex-1 bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-sm text-gray-900 focus:outline-none focus:border-[#3486cf] focus:ring-1 focus:ring-[#3486cf]/20"
            />
            {promo && (
              <button onClick={() => { setPromo(""); setFromDemo(false); try { window.sessionStorage.removeItem("ky_promo"); } catch {} }}
                className="text-xs text-gray-400 hover:text-gray-600 px-2 py-2 whitespace-nowrap">
                Remove
              </button>
            )}
          </div>
          <p className="text-[11px] text-gray-400 mt-1.5 text-center">Applied automatically at checkout, or change it here. You can also enter one on the payment page.</p>
        </div>

        {/* Plan cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {PLANS.map((plan) => (
            <div
              key={plan.id}
              className={`bg-white rounded-2xl border p-6 flex flex-col ${
                plan.featured
                  ? "border-[#3486cf] shadow-lg ring-1 ring-[#3486cf]/10"
                  : "border-gray-200"
              }`}
            >
              {plan.featured && (
                <div className="mb-3">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#3486cf] bg-blue-50 px-2.5 py-1 rounded-full">
                    Most popular
                  </span>
                </div>
              )}

              <p className="font-bold text-gray-900 text-lg mb-0.5">{plan.name}</p>
              <p className="text-xs text-gray-400 mb-4">{plan.tagline}</p>

              <div className="mb-5">
                <span className="text-3xl font-bold text-gray-900">${plan.price}</span>
                <span className="text-sm text-gray-400">/mo</span>
              </div>

              <ul className="space-y-2.5 mb-6 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-sm text-gray-600">
                    <CheckIcon />
                    {f}
                  </li>
                ))}
              </ul>

              <button
                onClick={() => handleSelect(plan.id)}
                disabled={!!loading}
                className={`w-full py-2.5 rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${
                  plan.featured
                    ? "bg-[#3486cf] text-white hover:bg-[#2a6dab]"
                    : "border border-gray-200 text-gray-700 hover:border-[#3486cf] hover:text-[#3486cf]"
                }`}
              >
                {loading === plan.id ? "Redirecting…" : "Get Started →"}
              </button>
            </div>
          ))}
        </div>

        <p className="text-center text-xs text-gray-400 mt-8">
          Have a promo code? You&apos;ll be able to enter it at checkout. Cancel anytime.
        </p>

        <p className="text-center text-[11px] text-gray-400 mt-3 max-w-lg mx-auto">
          By continuing to checkout you agree to our{" "}
          <a href="/legal/billing" target="_blank" rel="noopener noreferrer" className="underline hover:text-gray-600">Subscription &amp; Billing Terms</a>{" "}
          and{" "}
          <a href="/legal/payments" target="_blank" rel="noopener noreferrer" className="underline hover:text-gray-600">Payment Processing Terms</a>.
        </p>
      </div>
    </div>
  );
}
