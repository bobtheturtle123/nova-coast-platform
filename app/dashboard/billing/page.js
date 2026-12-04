"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { isDemo, getDemoBilling } from "@/lib/demoData";
import {
  getPlan,
  getEffectivePlan,
  getSeatLimit,
  getListingLimit,
  getAddonCaps,
  isUnlimitedTenant,
  NEXT_PLAN,
} from "@/lib/plans";

// Display order for the comparison grid (sources name/price/limits from lib/plans).
const PLAN_IDS = ["solo", "studio", "pro", "scale"];
const PLAN_TAGLINES = {
  solo:   "Solo real estate media photographers",
  studio: "Small teams & growing media businesses",
  pro:    "Growing teams with higher volume",
  scale:  "High-volume media teams",
};
const PLAN_NAMES  = { solo: "Solo", studio: "Studio", pro: "Pro", scale: "Scale", starter: "Solo" };
const PLAN_PRICES = { solo: 49, studio: 99, pro: 179, scale: 349, starter: 49 };
const PLAN_LIMITS = { solo: 125, studio: 300, pro: 600, scale: 1000, starter: 125 };
const BASE_SEATS  = { solo: 1, studio: 3, pro: 5, scale: 10, starter: 1 };
const NEXT_PLAN_NAME = { solo: "Studio", studio: "Pro", pro: "Scale", scale: null, starter: "Studio" };
const PLAN_ORDER     = { solo: 0, starter: 0, studio: 1, pro: 2, scale: 3 };

const TOPUP_PACKS = [
  { pack: "pack25",  label: "+25 Credits",  price: "$175", priceNum: 175, credits: 25 },
  { pack: "pack50",  label: "+50 Credits",  price: "$325", priceNum: 325, credits: 50 },
  { pack: "pack100", label: "+100 Credits", price: "$600", priceNum: 600, credits: 100 },
];

const nf = (n) => Number(n || 0).toLocaleString();

function isStripeNotConfigured(errorMsg) {
  if (!errorMsg) return false;
  const lower = errorMsg.toLowerCase();
  return lower.includes("invalid plan") || lower.includes("no such price") || lower.includes("price_");
}

export default function BillingPage() {
  const [tenant,           setTenant]          = useState(null);
  const [listingsThisYear, setListingsThisYear] = useState(0);
  const [teamMemberCount,  setTeamMemberCount]  = useState(0);
  const [loading,       setLoading]      = useState(true);
  const [working,       setWorking]      = useState(false);
  const [msg,           setMsg]          = useState({ text: "", type: "error" });
  const [cancelStep,      setCancelStep]     = useState(null); // null | "feedback" | "discount"
  // Live Stripe payment-setup status — never trust the stored boolean alone.
  const [connectStatus,   setConnectStatus]  = useState(null); // null = loading
  const [cancelReason,    setCancelReason]   = useState("");
  const [cancelNote,      setCancelNote]     = useState("");
  const [discountSaving,  setDiscountSaving] = useState(false);
  const [downgradeTarget, setDowngradeTarget] = useState(null); // { planId, seatBlock }
  const [upgradeTarget,   setUpgradeTarget]   = useState(null); // { planId }
  const [agentProWorking, setAgentProWorking] = useState(false);
  const [isOwner,       setIsOwner]      = useState(true); // staff admins cannot manage billing
  const [seatTarget,    setSeatTarget]   = useState(null); // desired total add-on seats (selector)

  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.get("subscribed") === "true") {
      setMsg({ text: "You're subscribed! Welcome aboard. Your plan is now active.", type: "success" });
    }
    if (searchParams.get("topup") === "success") {
      setMsg({ text: "Listing credits added successfully. Your balance has been updated.", type: "success" });
    }
    if (searchParams.get("agentpro") === "success") {
      setMsg({ text: "Agent Pro is now active. All your agents can access Pro features.", type: "success" });
    }
  }, [searchParams]);

  useEffect(() => {
    if (isDemo()) {
      const d = getDemoBilling();
      setTenant(d.tenant);
      setListingsThisYear(d.listingsThisYear);
      setTeamMemberCount(d.teamMemberCount);
      setLoading(false);
      return;
    }
    auth.currentUser?.getIdTokenResult().then(async (result) => {
      // Manager/staff cannot manage billing; admin and owner can.
      const role = result.claims.role;
      if (role === "manager" || role === "staff") setIsOwner(false);

      const token = result.token;
      const [tenantRes, statsRes, teamRes] = await Promise.all([
        fetch("/api/dashboard/tenant", { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/stats",  { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/team",   { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      let tenantData = null;
      if (tenantRes.ok) { const data = await tenantRes.json(); tenantData = data.tenant; }
      if (statsRes.ok)  { const data = await statsRes.json();  setListingsThisYear(data.stats?.listingsThisYear || 0); }
      if (teamRes.ok)   { const data = await teamRes.json();   setTeamMemberCount(data.members?.length || 0); }

      // If no subscription recorded but we have a Stripe customer, sync from Stripe to recover
      // missed webhooks before rendering the billing UI (prevents showing "Get started" for already-paid users).
      if (tenantData && !tenantData.stripeSubscriptionId && !tenantData.permanentPlan && tenantData.stripeCustomerId) {
        try {
          const syncRes = await fetch("/api/billing/sync", { headers: { Authorization: `Bearer ${token}` } });
          if (syncRes.ok) {
            const syncData = await syncRes.json();
            if (syncData.synced) {
              const refreshed = await fetch("/api/dashboard/tenant", { headers: { Authorization: `Bearer ${token}` } });
              if (refreshed.ok) { const d = await refreshed.json(); tenantData = d.tenant || tenantData; }
            }
          }
        } catch {}
      }

      setTenant(tenantData);
      setLoading(false);
    });
  }, []);

  function setError(text) {
    if (isStripeNotConfigured(text)) {
      setMsg({
        text: "Stripe is not yet configured. Contact support or add STRIPE_PRICE_* environment variables.",
        type: "config",
      });
    } else {
      setMsg({ text, type: "error" });
    }
  }

  async function openPortal() {
    setWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError(data.error || "Could not open billing portal.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function updateSeats(quantity) {
    setWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/seats", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ quantity }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Could not update seats."); return; }
      setTenant((t) => ({ ...t, addonSeats: data.addonSeats }));
      setSeatTarget(data.addonSeats);
      setMsg({
        text: data.charged
          ? "Seats added — your card on file was charged the prorated amount."
          : "Seats updated. The lower amount applies from your next billing cycle (no refund for the current month).",
        type: "success",
      });
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function subscribe(plan) {
    setWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError(data.error || "Could not start checkout.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function buyTopup(pack) {
    setWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ pack }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError(data.error || "Could not start checkout.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function subscribeAgentPro() {
    setAgentProWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/agent-pro", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError(data.error || "Could not start Agent Pro checkout.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setAgentProWorking(false);
    }
  }

  useEffect(() => {
    auth.currentUser?.getIdToken().then(async (t) => {
      try {
        const r = await fetch("/api/dashboard/connect/status", { headers: { Authorization: `Bearer ${t}` } });
        setConnectStatus(r.ok ? await r.json() : { status: "temporarily_unavailable", ok: false });
      } catch {
        setConnectStatus({ status: "temporarily_unavailable", ok: false });
      }
    });
  }, []);

  async function startConnect() {
    setWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/connect/onboard", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError(data.error || "Could not start Stripe Connect.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  if (loading) return (
    <div className="p-8 flex justify-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );

  // ── Authoritative entitlement resolution (lib/plans.js) ──────────────────────
  // Resolve the *effective* plan the same way the server does, so the UI can never
  // disagree with what the tenant is actually entitled to. `unlimited` is the free
  // lifetime plan stamped on owner/super-admin accounts — it renders as a comped
  // "Scale — Lifetime" with no price, no trial, and unlimited seats/credits.
  const isUnlimited   = isUnlimitedTenant(tenant);
  const effPlan       = getEffectivePlan(tenant);          // "unlimited" | "solo" | …
  const planConfig    = getPlan(effPlan);                  // canonical tier record
  const planName      = planConfig.name;                   // "Scale" for unlimited
  // Comparison-grid key: unlimited maps onto the Scale column for highlighting.
  const planKey       = effPlan === "unlimited" ? "scale" : effPlan;

  const status        = tenant?.subscriptionStatus || "inactive";
  const hasStripeSub  = !!tenant?.stripeSubscriptionId;
  const cancelAtPeriodEnd = !!tenant?.cancelAtPeriodEnd;
  // A canceled/inactive subscription is no longer a live membership even if an id
  // lingers on the record.
  const isCanceled    = status === "canceled" || status === "inactive";
  // A self-managed, billable Stripe membership (the only thing "Manage subscription"
  // can act on).
  const subscribed    = hasStripeSub && !isCanceled;
  // Genuine Stripe free trial (real subscription, provider says trialing).
  const isTrialing    = status === "trialing" && hasStripeSub;
  // Manually-assigned / comped plan: has a permanentPlan but no Stripe subscription,
  // so it's NOT being charged — never imply the advertised price.
  const isComped      = !isUnlimited && !!tenant?.permanentPlan && !hasStripeSub;

  function formatRenewalDate(raw) {
    if (!raw) return null;
    const d = raw?.seconds ? new Date(raw.seconds * 1000) : new Date(raw);
    return isNaN(d) ? null : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  const renewalDateStr = formatRenewalDate(tenant?.subscriptionRenewalAt);

  const agentProActive    = !!(tenant?.agentProActive);
  const agentProSubStatus = tenant?.agentProSubscriptionStatus || null;

  const addonListings  = tenant?.addonListings || 0;
  const addonSeats     = tenant?.addonSeats || 0;

  // Effective limits straight from the entitlement system.
  const listingLimit      = getListingLimit(effPlan, addonListings);
  const listingsUsed      = listingsThisYear;
  const listingsUnlimited = isUnlimited; // lifetime plan → don't render a fake %/bar
  const listingPct        = listingsUnlimited ? 0 : Math.min(100, Math.round((listingsUsed / listingLimit) * 100));

  const totalSeats     = getSeatLimit(effPlan, addonSeats); // null = unlimited (lifetime)
  const seatsUnlimited = totalSeats === null;
  const seatsUsed      = teamMemberCount + 1; // +1 for owner
  const seatPct        = seatsUnlimited ? 0 : Math.min(100, Math.round((seatsUsed / totalSeats) * 100));

  // Add-on expansion caps (null = no cap, e.g. paid Scale). getAddonCaps falls back
  // to Solo for unknown ids; comped/unlimited accounts never see the Add-ons section.
  const caps           = getAddonCaps(planKey);
  const nextPlanName   = NEXT_PLAN_NAME[effPlan] || NEXT_PLAN_NAME[planKey] || null;
  const topupCap       = caps.topupListings;
  const topupAtCap     = topupCap !== null && addonListings >= topupCap;
  const topupRemaining = topupCap === null ? null : topupCap - addonListings;
  const seatCap        = caps.extraSeats; // 0 = not allowed, null = unlimited
  const seatAtCap      = seatCap !== null && addonSeats >= seatCap;

  // Monthly price for the effective plan (advertised rate). Comped/unlimited = $0.
  const monthlyPrice   = isUnlimited ? 0 : (planConfig.monthlyPrice ?? PLAN_PRICES[planKey] ?? 0);
  // Retention discount reduces the *actual* next charge — show advertised vs actual.
  const discount       = tenant?.retentionDiscount;
  const discountActive = (() => {
    if (!discount?.active) return false;
    const appliedMs = discount.appliedAt ? new Date(discount.appliedAt).getTime() : Date.now();
    const expiresMs = appliedMs + (discount.months || 3) * 31 * 24 * 60 * 60 * 1000;
    return Date.now() < expiresMs;
  })();
  const discountOffMonthly = discountActive ? (discount.amountOffCents || 0) / 100 : 0;
  const nextCharge     = Math.max(0, monthlyPrice - discountOffMonthly);

  async function changePlan(targetPlanId) {
    setWorking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan: targetPlanId }),
      });
      const data = await res.json();
      if (res.ok) {
        setMsg({ text: `Plan changed to ${PLAN_NAMES[targetPlanId]}. Proration applied automatically.`, type: "success" });
        setTenant((t) => t ? { ...t, subscriptionPlan: targetPlanId } : t);
      } else {
        setError(data.error || "Could not change plan.");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  function handlePlanChange(targetPlanId) {
    const fromOrder = PLAN_ORDER[planKey] ?? 0;
    const toOrder   = PLAN_ORDER[targetPlanId] ?? 0;
    // Upgrades show an upsell (what you gain) — never the downgrade "you'll lose" warning.
    if (toOrder > fromOrder) {
      setUpgradeTarget({ planId: targetPlanId });
      return;
    }
    const targetSeats = BASE_SEATS[targetPlanId];
    if (toOrder < fromOrder && targetSeats !== null && seatsUsed > targetSeats) {
      setDowngradeTarget({ planId: targetPlanId, seatBlock: true });
      return;
    }
    setDowngradeTarget({ planId: targetPlanId, seatBlock: false });
  }

  async function submitCancelFeedback(applyDiscount) {
    setDiscountSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/cancel-feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason: cancelReason, note: cancelNote, applyDiscount }),
      });
      const data = await res.json().catch(() => ({}));
      if (applyDiscount) {
        if (data.discountApplied) {
          setTenant((t) => ({ ...(t || {}), retentionDiscount: { active: true, amountOffCents: 2000, months: 3, appliedAt: new Date().toISOString() } }));
          setMsg({ text: "Discount applied: $20/month off your next 3 invoices. You'll see it on your billing page below.", type: "success" });
        } else {
          setMsg({ text: "This discount has already been used on your account.", type: "error" });
        }
        setCancelStep(null); setCancelReason(""); setCancelNote("");
      } else {
        setCancelStep(null); setCancelReason(""); setCancelNote("");
        openPortal();
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setDiscountSaving(false);
    }
  }

  const msgStyles = {
    success: "bg-green-50 border border-green-300 text-green-800",
    error:   "bg-red-50 border border-red-300 text-red-800",
    config:  "bg-amber-50 border border-amber-300 text-amber-900",
  };

  // Status pill (presentation only — derived, never raw).
  const statusPill = (() => {
    if (isUnlimited)          return { label: "Lifetime", cls: "bg-[#3486cf]/10 text-[#2a6dab]" };
    if (isComped)             return { label: "Included", cls: "bg-emerald-50 text-emerald-700" };
    if (isTrialing)           return { label: "Free trial", cls: "bg-[#3486cf]/10 text-[#2a6dab]" };
    if (status === "active")  return { label: "Active", cls: "bg-emerald-50 text-emerald-700" };
    if (status === "past_due")return { label: "Past due", cls: "bg-red-50 text-red-700" };
    if (cancelAtPeriodEnd && subscribed) return { label: "Canceling", cls: "bg-amber-50 text-amber-700" };
    if (subscribed)           return { label: "Active", cls: "bg-emerald-50 text-emerald-700" };
    return { label: "No subscription", cls: "bg-gray-100 text-gray-600" };
  })();

  const cardBase = "rounded-xl border border-[color:var(--border-subtle)] bg-white p-4 sm:p-6";

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      {/* Page header */}
      <div className="mb-6">
        <h1 className="text-[28px] sm:text-[30px] font-bold text-[#0F172A] leading-tight">Billing &amp; Subscription</h1>
        <p className="text-sm text-gray-500 mt-1">Manage your KyoriaOS plan, usage, add-ons, and payment settings.</p>
      </div>

      {/* Active retention discount banner */}
      {discountActive && (
        <div className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 mb-5">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2" className="flex-shrink-0 mt-0.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
          <div>
            <p className="text-sm font-semibold text-emerald-800">
              ${((discount.amountOffCents || 2000) / 100).toFixed(0)}/month discount active
              {discount.months ? ` for ${discount.months} months` : ""}
            </p>
            <p className="text-xs text-emerald-700">
              Applied{discount.appliedAt ? ` ${new Date(discount.appliedAt).toLocaleDateString()}` : ""}. It comes off your next {discount.months || 3} invoices automatically.
            </p>
          </div>
        </div>
      )}

      {/* Feedback message */}
      {msg.text && (
        <div className={`text-sm px-4 py-3 rounded-xl mb-5 font-medium ${msgStyles[msg.type] || msgStyles.error}`}>
          {msg.type === "config" && <span className="font-bold block mb-0.5">Configuration required</span>}
          {msg.text}
        </div>
      )}

      {!isOwner && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-5">
          Billing is managed by the account owner. You can view this page, but changes are disabled.
        </div>
      )}

      <div className="space-y-6">
        {/* ════════════ SECTION 1 — CURRENT PLAN (hero) ════════════ */}
        <section>
          <h2 className="text-[18px] sm:text-[20px] font-semibold text-[#0F172A] mb-3">Current plan</h2>
          <div className="rounded-xl border-2 border-[#0F172A]/90 bg-gradient-to-br from-[#0F172A] to-[#1e293b] text-white p-5 sm:p-7 shadow-sm">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
              {/* Info (left) */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5 mb-2">
                  <span className="text-xl sm:text-2xl font-bold">{planName}</span>
                  <span className={`text-[11px] px-2.5 py-1 rounded-full font-semibold ${statusPill.cls}`}>{statusPill.label}</span>
                  {isUnlimited && <span className="text-[11px] px-2.5 py-1 rounded-full font-semibold bg-white/10 text-white/80">Unlimited</span>}
                </div>

                {/* Price line — distinguish advertised rate from actual next charge */}
                {isUnlimited ? (
                  <p className="text-[15px] text-white/70">Complimentary lifetime plan — no charge.</p>
                ) : isComped ? (
                  <p className="text-[15px] text-white/70">Plan assigned by your account administrator — no charge to you.</p>
                ) : (
                  <div className="flex items-baseline gap-2 flex-wrap">
                    {discountActive && (
                      <span className="text-lg text-white/40 line-through">${nf(monthlyPrice)}</span>
                    )}
                    <span className="text-[28px] sm:text-[32px] font-bold leading-none">${nf(discountActive ? nextCharge : monthlyPrice)}</span>
                    <span className="text-sm text-white/60">/month</span>
                  </div>
                )}

                {/* State details */}
                <div className="mt-4 space-y-1.5 text-[13px] text-white/70">
                  {isTrialing && (
                    <p className="text-white/90">
                      Free trial{renewalDateStr ? <> — your first payment of <span className="font-semibold">${nf(monthlyPrice)}</span> is on <span className="font-semibold">{renewalDateStr}</span></> : <> active. You are not being charged yet.</>}.
                    </p>
                  )}
                  {!isTrialing && subscribed && status === "active" && renewalDateStr && !cancelAtPeriodEnd && (
                    <p>Next payment of <span className="font-semibold text-white/90">${nf(nextCharge)}</span> on <span className="font-semibold text-white/90">{renewalDateStr}</span>.</p>
                  )}
                  {status === "past_due" && (
                    <p className="text-red-300 font-medium">Payment past due — update your payment method to avoid service interruption.</p>
                  )}
                  {cancelAtPeriodEnd && subscribed && (
                    <p className="text-amber-200">
                      Scheduled to cancel{renewalDateStr ? ` on ${renewalDateStr}` : " at the end of this billing period"}. You keep access until then — use “Manage subscription” to resume.
                    </p>
                  )}
                  {!subscribed && !isUnlimited && !isComped && (
                    <p>
                      {isCanceled && hasStripeSub
                        ? "Your membership is canceled. Choose a plan below to reactivate."
                        : "No active subscription. Choose a plan below to get started."}
                    </p>
                  )}
                  {(isUnlimited || isComped) && (
                    <p>
                      {nf(listingLimit >= 1_000_000 ? 0 : listingLimit)}{listingsUnlimited ? "Unlimited listing credits" : `${nf(listingLimit)} listing credits / year`}
                      {" · "}
                      {seatsUnlimited ? "unlimited team seats" : `${nf(totalSeats)} team seats`}.
                    </p>
                  )}
                </div>
              </div>

              {/* Action (right on desktop, below on mobile) */}
              <div className="flex flex-col gap-2.5 w-full lg:w-auto lg:min-w-[220px] lg:items-stretch">
                {isOwner && !isDemo() && subscribed && (
                  <>
                    <button onClick={openPortal} disabled={working}
                      className="inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-xl bg-white text-[#0F172A] text-sm font-semibold hover:bg-white/90 transition-colors disabled:opacity-50">
                      {working ? "Loading…" : "Manage subscription"}
                    </button>
                    {!cancelAtPeriodEnd && (
                      <button onClick={() => setCancelStep("feedback")} disabled={working}
                        className="inline-flex items-center justify-center min-h-11 px-5 rounded-xl border border-white/25 text-white/80 text-[13px] font-medium hover:bg-white/10 transition-colors disabled:opacity-50">
                        Cancel subscription
                      </button>
                    )}
                  </>
                )}
                {isOwner && !isDemo() && !subscribed && !isUnlimited && !isComped && (
                  <a href="#plans"
                    className="inline-flex items-center justify-center min-h-11 px-5 rounded-xl bg-[#3486cf] text-white text-sm font-semibold hover:bg-[#2a6dab] transition-colors">
                    {isCanceled && hasStripeSub ? "Reactivate plan" : "Choose a plan"}
                  </a>
                )}
                {(isUnlimited || isComped) && (
                  <div className="rounded-xl bg-white/10 px-4 py-3 text-center">
                    <p className="text-sm font-semibold text-white">No action needed</p>
                    <p className="text-[12px] text-white/60 mt-0.5">This plan is managed for you.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ════════════ SECTION 2 — USAGE & LIMITS ════════════ */}
        <section>
          <h2 className="text-[18px] sm:text-[20px] font-semibold text-[#0F172A] mb-3">Usage &amp; limits</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Listing credits */}
            <div className={cardBase}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[15px] font-semibold text-[#0F172A]">Listing credits</h3>
                <span className="text-xs text-gray-400">Annual allowance</span>
              </div>
              {listingsUnlimited ? (
                <>
                  <p className="text-[26px] sm:text-[30px] font-bold text-[#0F172A] leading-none">{nf(listingsUsed)} <span className="text-base font-semibold text-gray-400">used</span></p>
                  <p className="text-sm text-emerald-600 font-medium mt-2">Unlimited listing credits</p>
                </>
              ) : (
                <>
                  <p className="text-[26px] sm:text-[30px] font-bold text-[#0F172A] leading-none">
                    {nf(listingsUsed)} <span className="text-base font-semibold text-gray-400">/ {nf(listingLimit)}</span>
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {nf(Math.max(0, listingLimit - listingsUsed))} remaining
                    {addonListings > 0 && <span className="ml-1">· includes +{nf(addonListings)} add-on</span>}
                  </p>
                  <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden mt-3">
                    <div className={`h-full rounded-full transition-all duration-500 ${listingPct >= 90 ? "bg-red-500" : listingPct >= 70 ? "bg-amber-400" : "bg-[#0F172A]"}`} style={{ width: `${listingPct}%` }} />
                  </div>
                  <p className="text-xs text-gray-400 mt-2">{listingPct}% used · resets annually</p>
                  {listingPct >= 90 && (
                    <p className="text-xs text-red-600 mt-1.5 font-medium">Approaching your limit — add a credit pack below or upgrade.</p>
                  )}
                </>
              )}
            </div>

            {/* Team seats */}
            <div className={cardBase}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[15px] font-semibold text-[#0F172A]">Team seats</h3>
                <span className="text-xs text-gray-400">Internal members</span>
              </div>
              {seatsUnlimited ? (
                <>
                  <p className="text-[26px] sm:text-[30px] font-bold text-[#0F172A] leading-none">{nf(seatsUsed)} <span className="text-base font-semibold text-gray-400">in use</span></p>
                  <p className="text-sm text-emerald-600 font-medium mt-2">Unlimited team seats</p>
                </>
              ) : (
                <>
                  <p className="text-[26px] sm:text-[30px] font-bold text-[#0F172A] leading-none">
                    {nf(seatsUsed)} <span className="text-base font-semibold text-gray-400">/ {nf(totalSeats)}</span>
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {Math.max(0, totalSeats - seatsUsed)} seat{totalSeats - seatsUsed !== 1 ? "s" : ""} remaining
                    {addonSeats > 0 && <span className="ml-1">· includes +{nf(addonSeats)} add-on</span>}
                  </p>
                  <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden mt-3">
                    <div className={`h-full rounded-full transition-all duration-500 ${seatPct >= 90 ? "bg-red-500" : seatPct >= 70 ? "bg-amber-400" : "bg-[#0F172A]"}`} style={{ width: `${seatPct}%` }} />
                  </div>
                  <p className="text-xs text-gray-400 mt-2">{seatPct}% used · includes you</p>
                  {seatPct >= 90 && (
                    <p className="text-xs text-red-600 mt-1.5 font-medium">Approaching your seat limit — add a seat below{nextPlanName ? ` or upgrade to ${nextPlanName}` : ""}.</p>
                  )}
                </>
              )}
            </div>
          </div>
        </section>

        {/* ════════════ SECTION 3 — ADD-ONS (hidden for comped/unlimited) ════════════ */}
        {!isUnlimited && !isComped && isOwner && (
          <section>
            <h2 className="text-[18px] sm:text-[20px] font-semibold text-[#0F172A] mb-1">Add-ons</h2>
            <p className="text-sm text-gray-500 mb-3">Expand your plan without changing tiers.</p>
            <div className="space-y-4">
              {/* Listing credit bundles */}
              <div className={cardBase}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-[15px] font-semibold text-[#0F172A]">Listing credit bundles</h3>
                  {topupCap !== null
                    ? <span className="text-xs text-gray-400">{nf(addonListings)} / {nf(topupCap)} add-on credits used</span>
                    : <span className="text-xs text-gray-400">No cap on your plan</span>}
                </div>

                {topupAtCap ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <p className="text-sm font-semibold text-amber-900 mb-1">Credit expansion limit reached</p>
                    <p className="text-xs text-amber-700 mb-3">
                      Your {PLAN_NAMES[planKey]} plan supports up to {nf(topupCap)} add-on listing credits.
                      {nextPlanName && ` Upgrading to ${nextPlanName} significantly increases your capacity.`}
                    </p>
                    {nextPlanName && (
                      <button onClick={() => handlePlanChange(Object.keys(PLAN_ORDER).find((k) => PLAN_ORDER[k] === (PLAN_ORDER[planKey] ?? 0) + 1))} disabled={working} className="btn-primary text-xs">
                        {working ? "…" : `Upgrade to ${nextPlanName} →`}
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-[color:var(--border-subtle)]">
                      {(planKey === "scale" ? TOPUP_PACKS.filter((t) => t.credits >= 50) : TOPUP_PACKS).map((t) => {
                        const wouldExceed = topupCap !== null && (addonListings + t.credits) > topupCap;
                        const disabled    = working || wouldExceed;
                        return (
                          <div key={t.pack} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#0F172A]">{t.label.replace("+", "")} listing credits</p>
                              <p className="text-xs text-gray-400">{t.price} one-time · non-refundable · added immediately</p>
                              {wouldExceed && <p className="text-xs text-amber-600 mt-0.5">Exceeds your plan&apos;s add-on limit</p>}
                            </div>
                            <button onClick={() => buyTopup(t.pack)} disabled={disabled}
                              className={`shrink-0 inline-flex items-center justify-center min-h-11 px-4 rounded-xl text-sm font-semibold transition-colors ${wouldExceed ? "bg-gray-100 text-gray-400 cursor-not-allowed" : "bg-[#0F172A] text-white hover:bg-[#1e293b] disabled:opacity-50"}`}>
                              {t.price}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    {!topupAtCap && topupRemaining !== null && topupRemaining <= 50 && nextPlanName && (
                      <p className="text-xs text-amber-600 mt-3">
                        {nf(topupRemaining)} add-on credits remaining on this plan — {nextPlanName} offers more annual credits and higher capacity.
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* Additional team seats — only where the plan supports paid seats */}
              {seatCap !== 0 && (
                <div className={cardBase}>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <h3 className="text-[15px] font-semibold text-[#0F172A]">Additional team seats</h3>
                    {seatCap !== null
                      ? <span className="text-xs text-gray-400">{nf(addonSeats)} / {nf(seatCap)} add-on seats used</span>
                      : <span className="text-xs text-gray-400">No cap on your plan</span>}
                  </div>
                  <p className="text-xs text-gray-400 mb-3">$19/month per seat · recurring · prorated on your next invoice.</p>

                  {seatAtCap ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                      <p className="text-sm font-semibold text-amber-900 mb-1">Seat expansion limit reached</p>
                      <p className="text-xs text-amber-700 mb-3">
                        Your {PLAN_NAMES[planKey]} plan supports up to {nf(seatCap)} additional seats.
                        {nextPlanName && ` ${nextPlanName} includes more built-in seats.`}
                      </p>
                      {nextPlanName && (
                        <button onClick={() => handlePlanChange(Object.keys(PLAN_ORDER).find((k) => PLAN_ORDER[k] === (PLAN_ORDER[planKey] ?? 0) + 1))} disabled={working} className="btn-primary text-xs">
                          {working ? "…" : `Upgrade to ${nextPlanName} →`}
                        </button>
                      )}
                    </div>
                  ) : (
                    (() => {
                      const max     = seatCap === null ? 50 : seatCap;
                      const target  = seatTarget ?? addonSeats;
                      const changed = target !== addonSeats;
                      return (
                        <div className="flex flex-wrap items-center gap-4">
                          <div className="inline-flex items-center rounded-lg border border-gray-200 overflow-hidden">
                            <button onClick={() => setSeatTarget(Math.max(0, target - 1))} disabled={working || target <= 0}
                              className="min-h-11 px-4 text-lg leading-none text-gray-600 hover:bg-gray-50 disabled:opacity-30">−</button>
                            <span className="px-4 py-2 text-sm font-semibold text-[#0F172A] min-w-[3rem] text-center border-x border-gray-200">{target}</span>
                            <button onClick={() => setSeatTarget(Math.min(max, target + 1))} disabled={working || target >= max}
                              className="min-h-11 px-4 text-lg leading-none text-gray-600 hover:bg-gray-50 disabled:opacity-30">+</button>
                          </div>
                          <div className="text-sm min-w-0">
                            <p className="font-semibold text-[#0F172A]">{target} add-on seat{target !== 1 ? "s" : ""} · ${target * 19}/mo</p>
                            <p className="text-xs text-gray-400">
                              {changed
                                ? (target > addonSeats
                                    ? `Adds ${target - addonSeats} seat${target - addonSeats !== 1 ? "s" : ""} — your card is charged the prorated amount now.`
                                    : `Removing seats — the lower price starts next cycle (no refund this month).`)
                                : (addonSeats > 0 ? `Currently ${addonSeats} add-on seat${addonSeats !== 1 ? "s" : ""}.` : "Use − / + to adjust, then confirm.")}
                            </p>
                          </div>
                          {changed && (
                            <button onClick={() => updateSeats(target)} disabled={working}
                              className="inline-flex items-center justify-center min-h-11 px-5 rounded-xl bg-[#3486cf] text-white text-sm font-semibold hover:bg-[#2a6dab] transition-colors disabled:opacity-50">
                              {working ? "Updating…" : target > addonSeats ? "Confirm & pay prorated" : "Confirm reduction"}
                            </button>
                          )}
                        </div>
                      );
                    })()
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ════════════ SECTION 4 — SUBSCRIPTION PLANS (comparison) ════════════ */}
        <section id="plans">
          <h2 className="text-[18px] sm:text-[20px] font-semibold text-[#0F172A] mb-1">
            {subscribed || isUnlimited || isComped ? "Compare plans" : "Choose a plan"}
          </h2>
          <p className="text-sm text-gray-500 mb-3">
            {isUnlimited || isComped
              ? "Your plan is managed for you — this is how the standard tiers compare."
              : subscribed ? "Upgrade or downgrade anytime. Changes are prorated." : "Pick the tier that fits your volume."}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {PLAN_IDS.map((id) => {
              const p         = getPlan(id);
              const isCurrent = planKey === id;
              const isNextTier = (subscribed) && PLAN_ORDER[id] === (PLAN_ORDER[planKey] ?? 0) + 1;
              const isUpgrade  = PLAN_ORDER[id] > (PLAN_ORDER[planKey] ?? 0);
              return (
                <div key={id}
                  className="flex flex-col rounded-xl border p-5 transition-all"
                  style={{
                    borderColor: isCurrent ? "#0F172A" : isNextTier ? "#3486cf" : "var(--border-subtle)",
                    borderWidth: isCurrent || isNextTier ? 2 : 1,
                    background: isCurrent ? "rgb(15 23 42 / 0.03)" : isNextTier ? "rgba(52,134,207,0.04)" : "white",
                  }}>
                  <div className="flex items-center gap-2 mb-1 min-h-[22px]">
                    {isCurrent && <span className="text-[10px] font-bold bg-[#0F172A] text-white px-2 py-0.5 rounded-full uppercase tracking-wide">Current</span>}
                    {isNextTier && !isCurrent && <span className="text-[10px] font-bold text-white px-2 py-0.5 rounded-full uppercase tracking-wide" style={{ background: "#3486cf" }}>Recommended</span>}
                  </div>
                  <p className="text-base font-bold text-[#0F172A]">{p.name}</p>
                  <p className="text-[11px] text-[#3486cf] font-medium mb-2 min-h-[28px]">{PLAN_TAGLINES[id]}</p>
                  <p className="text-[26px] font-bold text-[#0F172A] leading-none">${nf(p.monthlyPrice)}<span className="text-sm font-normal text-gray-400">/mo</span></p>
                  <ul className="mt-4 space-y-1.5 text-[13px] text-gray-600 flex-1">
                    <li className="flex items-start gap-2"><Dot /> {nf(p.activeListings)} listing credits / year</li>
                    <li className="flex items-start gap-2"><Dot /> {p.teamSeats === null ? "Unlimited" : p.teamSeats} team seat{p.teamSeats !== 1 ? "s" : ""}</li>
                    <li className="flex items-start gap-2"><Dot /> {p.transactionFeePct}% platform fee</li>
                  </ul>
                  <div className="mt-4">
                    {isCurrent ? (
                      <div className="w-full text-center min-h-11 flex items-center justify-center rounded-xl bg-gray-100 text-gray-500 text-sm font-semibold">
                        {isUnlimited ? "Your plan (Lifetime)" : isComped ? "Your plan" : "Current plan"}
                      </div>
                    ) : isUnlimited || isComped ? (
                      <div className="w-full text-center min-h-11 flex items-center justify-center rounded-xl border border-gray-200 text-gray-400 text-sm">—</div>
                    ) : subscribed && isOwner ? (
                      <button onClick={() => handlePlanChange(id)} disabled={working}
                        className={`w-full inline-flex items-center justify-center min-h-11 px-4 rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 ${isUpgrade ? "bg-[#3486cf] text-white hover:bg-[#2a6dab]" : "border border-gray-200 text-gray-700 hover:bg-gray-50"}`}>
                        {working ? "…" : isUpgrade ? "Upgrade" : "Downgrade"}
                      </button>
                    ) : isOwner ? (
                      <button onClick={() => subscribe(id)} disabled={working}
                        className="w-full inline-flex items-center justify-center min-h-11 px-4 rounded-xl bg-[#3486cf] text-white text-sm font-semibold hover:bg-[#2a6dab] transition-colors disabled:opacity-50">
                        {working ? "…" : "Get started"}
                      </button>
                    ) : (
                      <div className="w-full text-center min-h-11 flex items-center justify-center rounded-xl border border-gray-200 text-gray-400 text-sm">Owner only</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ════════════ SECTION 5 — PAYMENT & BILLING HISTORY ════════════ */}
        <section>
          <h2 className="text-[18px] sm:text-[20px] font-semibold text-[#0F172A] mb-1">Payment &amp; billing history</h2>
          <p className="text-sm text-gray-500 mb-3">Payment methods, invoices, and receipts for your KyoriaOS subscription.</p>
          <div className="space-y-4">
            {/* Stripe subscription portal */}
            <div className={cardBase}>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold text-[#0F172A]">Payment method &amp; invoices</h3>
                  <p className="text-sm text-gray-500 mt-0.5">
                    {subscribed
                      ? "Update your card, download invoices and receipts, and manage your subscription in Stripe's secure portal."
                      : isUnlimited || isComped
                        ? "Your plan isn't self-billed, so there's no payment method or subscription invoices for it."
                        : "Once you start a plan, your payment method and invoices will be available here."}
                  </p>
                </div>
                {subscribed && isOwner && !isDemo() && (
                  <button onClick={openPortal} disabled={working}
                    className="shrink-0 inline-flex items-center justify-center min-h-11 px-5 rounded-xl border border-gray-200 text-[#0F172A] text-sm font-semibold hover:bg-gray-50 transition-colors disabled:opacity-50">
                    {working ? "Loading…" : "Open billing portal"}
                  </button>
                )}
              </div>
            </div>

            {/* Stripe Connect — collecting from your own clients (kept separate) */}
            <div className={cardBase}>
              <h3 className="text-[15px] font-semibold text-[#0F172A] mb-1">Accepting client payments (Stripe Connect)</h3>
              <p className="text-xs text-gray-400 mb-4">Separate from your KyoriaOS subscription above — this is how your clients pay you for shoots.</p>
              {connectStatus === null ? (
                <div className="flex items-center gap-2 text-sm text-gray-400">
                  <div className="w-4 h-4 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
                  Checking payment setup…
                </div>
              ) : connectStatus.ok ? (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center flex-shrink-0">
                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" className="text-emerald-600"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  </div>
                  <div>
                    <p className="font-semibold text-emerald-700 text-sm">Connected — online payments enabled</p>
                    <p className="text-xs text-gray-400">Client payments flow to your bank account, minus the platform fee.</p>
                  </div>
                </div>
              ) : (
                (() => {
                  const LABELS = {
                    not_connected: "Not connected", charges_disabled: "Charges disabled", payouts_disabled: "Payouts disabled",
                    restricted: "Restricted", information_required: "Information required", capability_inactive: "Setup incomplete",
                    account_disconnected: "Account disconnected", account_missing: "Account disconnected", temporarily_unavailable: "Temporarily unavailable",
                  };
                  return (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center flex-shrink-0">
                          <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-amber-500"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-amber-700 text-sm">{LABELS[connectStatus.status] || "Setup incomplete"}</p>
                          <p className="text-xs text-amber-700/80 break-words">
                            Online client payments are <strong>disabled</strong> until your Stripe setup is complete.
                            {connectStatus.detail ? ` (${connectStatus.detail})` : ""}
                          </p>
                        </div>
                      </div>
                      {connectStatus.status !== "temporarily_unavailable" && isOwner && (
                        <button onClick={startConnect} disabled={working}
                          className="shrink-0 inline-flex items-center justify-center min-h-11 px-5 rounded-xl bg-[#3486cf] text-white text-sm font-semibold hover:bg-[#2a6dab] transition-colors disabled:opacity-50">
                          {working ? "Loading…" : connectStatus.status === "not_connected" ? "Connect Stripe Account" : "Continue Stripe Setup"}
                        </button>
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Cancel modal — multi-step churn prevention */}
      {cancelStep && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={() => { setCancelStep(null); setCancelReason(""); setCancelNote(""); }}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}>

            {cancelStep === "feedback" && (
              <>
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center flex-shrink-0">
                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-amber-500">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-[#0F172A] text-[15px]">Before you go...</h3>
                    <p className="text-xs text-gray-400 mt-0.5">Help us understand why you&apos;re leaving</p>
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 mb-5">
                  <p className="text-xs font-semibold text-amber-800 mb-1.5">What happens when you cancel</p>
                  <ul className="text-xs text-amber-700 space-y-1 list-disc pl-4">
                    <li>You won&apos;t be able to take new orders or create new bookings.</li>
                    <li>Your public booking page and agent portal stop accepting new work.</li>
                    <li>You keep access until the end of your current billing period.</li>
                    <li>Existing galleries and delivered listings stay available to your clients.</li>
                    <li>You can resubscribe anytime to pick back up where you left off.</li>
                  </ul>
                </div>
                <div className="space-y-4 mb-5">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1.5">What&apos;s the main reason?</label>
                    <select value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}
                      className="input-field w-full text-sm">
                      <option value="">Select a reason…</option>
                      <option value="too_expensive">Too expensive</option>
                      <option value="not_using">Not using it enough</option>
                      <option value="missing_features">Missing features I need</option>
                      <option value="switching">Switching to another tool</option>
                      <option value="business_closed">Closing my business</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1.5">Anything else you&apos;d like us to know?</label>
                    <textarea value={cancelNote} onChange={(e) => setCancelNote(e.target.value)}
                      rows={3} placeholder="Optional feedback…"
                      className="input-field w-full text-sm resize-none" />
                  </div>
                </div>
                <div className="flex gap-3">
                  <button onClick={() => { setCancelStep(null); setCancelReason(""); setCancelNote(""); }}
                    className="flex-1 min-h-11 px-4 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors">
                    Stay on KyoriaOS
                  </button>
                  <button
                    onClick={() => {
                      if (!cancelReason) return;
                      if (tenant?.churnDiscountOffered) { submitCancelFeedback(false); } else { setCancelStep("discount"); }
                    }}
                    disabled={!cancelReason}
                    className="flex-1 min-h-11 px-4 rounded-xl bg-gray-800 text-white text-sm font-semibold hover:bg-gray-900 transition-colors disabled:opacity-40">
                    Continue →
                  </button>
                </div>
              </>
            )}

            {cancelStep === "discount" && (
              <>
                <div className="text-center mb-5">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 flex items-center justify-center mx-auto mb-3">
                    <svg width="24" height="24" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-emerald-600">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z" />
                    </svg>
                  </div>
                  <h3 className="font-semibold text-[#0F172A] text-lg">Here&apos;s a deal just for you</h3>
                  <p className="text-sm text-gray-500 mt-1">We&apos;d love to keep you around.</p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 mb-5 text-center">
                  <p className="text-3xl font-bold text-emerald-700 mb-1">$20<span className="text-lg font-normal text-emerald-600">/month off</span></p>
                  <p className="text-sm text-emerald-700 font-medium">for your next 3 months</p>
                  <p className="text-xs text-emerald-600 mt-2 opacity-75">One-time offer · applied automatically · no commitment required</p>
                </div>
                <div className="flex flex-col gap-2.5">
                  <button onClick={() => submitCancelFeedback(true)} disabled={discountSaving}
                    className="w-full min-h-11 px-4 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50">
                    {discountSaving ? "Applying…" : "Accept $20/month off →"}
                  </button>
                  <button onClick={() => submitCancelFeedback(false)} disabled={discountSaving}
                    className="w-full min-h-11 px-4 rounded-xl border border-gray-200 text-sm font-medium text-gray-500 hover:bg-gray-50 transition-colors disabled:opacity-40">
                    {discountSaving ? "…" : "No thanks, cancel anyway"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Downgrade warning / seat-block modal */}
      {downgradeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={() => setDowngradeTarget(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}>

            {downgradeTarget.seatBlock ? (
              <>
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center flex-shrink-0">
                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-red-500">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-[#0F172A] text-[15px]">Can&apos;t downgrade yet</h3>
                    <p className="text-xs text-gray-400 mt-0.5">Too many team members for {PLAN_NAMES[downgradeTarget.planId]}</p>
                  </div>
                </div>
                <p className="text-sm text-gray-600 mb-3">
                  The <strong>{PLAN_NAMES[downgradeTarget.planId]}</strong> plan supports <strong>{BASE_SEATS[downgradeTarget.planId]} seat{BASE_SEATS[downgradeTarget.planId] !== 1 ? "s" : ""}</strong>, but you currently have <strong>{seatsUsed} seat{seatsUsed !== 1 ? "s" : ""} in use</strong> (including yourself).
                </p>
                <p className="text-sm text-gray-500 mb-5">
                  Remove <strong>{seatsUsed - BASE_SEATS[downgradeTarget.planId]} team member{(seatsUsed - BASE_SEATS[downgradeTarget.planId]) !== 1 ? "s" : ""}</strong> from the Team page before downgrading.
                </p>
                <div className="flex gap-3">
                  <button onClick={() => setDowngradeTarget(null)}
                    className="flex-1 min-h-11 px-4 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors">
                    Close
                  </button>
                  <a href="/dashboard/team"
                    className="flex-1 text-center min-h-11 flex items-center justify-center px-4 rounded-xl bg-[#0F172A] text-white text-sm font-semibold hover:bg-[#1e293b] transition-colors">
                    Go to Team page →
                  </a>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center flex-shrink-0">
                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-amber-500">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-[#0F172A] text-[15px]">Downgrade to {PLAN_NAMES[downgradeTarget.planId]}?</h3>
                    <p className="text-xs text-gray-400 mt-0.5">Review what you&apos;ll lose</p>
                  </div>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4">
                  <p className="text-xs font-semibold text-amber-800 uppercase tracking-wide mb-2.5">You&apos;ll lose access to:</p>
                  <ul className="space-y-1.5">
                    {(() => {
                      const losses = [];
                      const fromLimit = PLAN_LIMITS[planKey] || 120;
                      const toLimit   = PLAN_LIMITS[downgradeTarget.planId] || 120;
                      if (fromLimit > toLimit) {
                        losses.push(`${fromLimit.toLocaleString()} → ${toLimit.toLocaleString()} listing credits per year`);
                      }
                      const fromSeats = BASE_SEATS[planKey];
                      const toSeats   = BASE_SEATS[downgradeTarget.planId];
                      if (fromSeats !== null && toSeats !== null && fromSeats > toSeats) {
                        losses.push(`Team seats: ${fromSeats} → ${toSeats} (extra members will lose access)`);
                      }
                      const FEE_PCT = { solo: 2.0, starter: 2.0, studio: 2.0, pro: 1.5, scale: 1.25 };
                      if ((FEE_PCT[planKey] || 2.0) < (FEE_PCT[downgradeTarget.planId] || 2.0)) {
                        losses.push(`Platform fee: ${FEE_PCT[planKey]}% → ${FEE_PCT[downgradeTarget.planId]}% per transaction`);
                      }
                      if (losses.length === 0) losses.push("Lower listing credits and feature limits apply");
                      return losses.map((l, i) => (
                        <li key={i} className="flex items-start gap-2 text-xs text-amber-800">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0 mt-1" />
                          {l}
                        </li>
                      ));
                    })()}
                  </ul>
                </div>
                <p className="text-xs text-gray-400 mb-5">Changes take effect at the end of your current billing period.</p>
                <div className="flex gap-3">
                  <button onClick={() => setDowngradeTarget(null)}
                    className="flex-1 min-h-11 px-4 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors">
                    Stay on {PLAN_NAMES[planKey]}
                  </button>
                  <button onClick={() => { setDowngradeTarget(null); changePlan(downgradeTarget.planId); }} disabled={working}
                    className="flex-1 min-h-11 px-4 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors disabled:opacity-50">
                    {working ? "Loading…" : `Downgrade to ${PLAN_NAMES[downgradeTarget.planId]} →`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Upgrade upsell modal */}
      {upgradeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={() => setUpgradeTarget(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-[#3486cf]/10 flex items-center justify-center flex-shrink-0">
                <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-[#3486cf]">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
              </div>
              <div>
                <h3 className="font-semibold text-[#0F172A] text-[15px]">Upgrade to {PLAN_NAMES[upgradeTarget.planId]}</h3>
                <p className="text-xs text-gray-400 mt-0.5">Here&apos;s what you unlock</p>
              </div>
            </div>
            <div className="bg-[#3486cf]/5 border border-[#3486cf]/20 rounded-xl p-4 mb-4">
              <p className="text-xs font-semibold text-[#1E5A8A] uppercase tracking-wide mb-2.5">You&apos;ll gain:</p>
              <ul className="space-y-1.5">
                {(() => {
                  const gains = [];
                  const fromLimit = PLAN_LIMITS[planKey] || 120;
                  const toLimit   = PLAN_LIMITS[upgradeTarget.planId] || 120;
                  if (toLimit > fromLimit) gains.push(`${fromLimit.toLocaleString()} → ${toLimit.toLocaleString()} listing credits per year`);
                  const fromSeats = BASE_SEATS[planKey];
                  const toSeats   = BASE_SEATS[upgradeTarget.planId];
                  if (fromSeats !== null && toSeats !== null && toSeats > fromSeats) gains.push(`Team seats: ${fromSeats} → ${toSeats}`);
                  const FEE_PCT = { solo: 2.0, starter: 2.0, studio: 2.0, pro: 1.5, scale: 1.25 };
                  if ((FEE_PCT[upgradeTarget.planId] || 2.0) < (FEE_PCT[planKey] || 2.0)) gains.push(`Lower platform fee: ${FEE_PCT[planKey]}% → ${FEE_PCT[upgradeTarget.planId]}% per transaction`);
                  if (gains.length === 0) gains.push("Higher limits and more features");
                  return gains.map((g, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-[#1E5A8A]">
                      <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" className="flex-shrink-0 mt-px text-[#3486cf]"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7"/></svg>
                      {g}
                    </li>
                  ));
                })()}
              </ul>
            </div>
            <p className="text-xs text-gray-400 mb-5">Upgrade is prorated — you&apos;re only charged the difference for the rest of this billing period.</p>
            <div className="flex gap-3">
              <button onClick={() => setUpgradeTarget(null)}
                className="flex-1 min-h-11 px-4 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors">
                Not now
              </button>
              <button onClick={() => { const id = upgradeTarget.planId; setUpgradeTarget(null); changePlan(id); }} disabled={working}
                className="flex-1 min-h-11 px-4 rounded-xl bg-[#3486cf] text-white text-sm font-semibold hover:bg-[#2a6dab] transition-colors disabled:opacity-50">
                {working ? "Loading…" : `Upgrade to ${PLAN_NAMES[upgradeTarget.planId]} →`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Dot() {
  return <span className="w-1.5 h-1.5 rounded-full bg-[#3486cf] flex-shrink-0 mt-[7px]" />;
}
