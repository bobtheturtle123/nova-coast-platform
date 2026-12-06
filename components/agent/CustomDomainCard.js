"use client";

import { useEffect, useState } from "react";

// Self-serve custom-domain connection for an agent's property website.
//
// The agent enters a domain THEY ALREADY OWN. If the studio charges a setup fee
// (tenant.customDomainCharge), clicking "Connect" sends them to Stripe to pay
// the studio's one-time connection fee; otherwise the request is saved for free.
// Either way the request is stored as PENDING and the studio finishes the actual
// DNS/hosting connection before it goes live.
//
// LEGAL: the fee is a setup/connection *service* fee for adding an already-owned
// domain to this website — never a charge to buy or register a domain. The copy
// below says so plainly, and the agent is pointed to third-party registrars if
// they don't yet own a domain. Keep that distinction intact in any edit.

const DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9\-\.]{1,61}[a-zA-Z0-9]\.[a-zA-Z]{2,}$/;

export default function CustomDomainCard({ slug, token, bookingId, pw }) {
  const [current, setCurrent] = useState(pw?.customDomain || null);
  const [fee, setFee] = useState({ enabled: false, amount: 0 });
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [justPaid, setJustPaid] = useState(false);

  // Load the studio's fee + the latest saved status. Also detect the Stripe
  // return (?domain=success|cancelled) so we can confirm/clear right away.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/${slug}/agent/custom-domain?token=${encodeURIComponent(token)}&bookingId=${encodeURIComponent(bookingId)}`);
        const data = await res.json();
        if (cancelled) return;
        if (data.fee) setFee(data.fee);
        if (data.customDomain !== undefined) setCurrent(data.customDomain);
      } catch { /* non-critical */ }
    })();

    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("domain") === "success") setJustPaid(true);
      if (sp.get("domain") === "cancelled") setMsg("Payment was cancelled — your domain hasn't been connected.");
      if (sp.get("domain")) {
        const url = new URL(window.location.href);
        url.searchParams.delete("domain");
        window.history.replaceState({}, "", url.toString());
      }
    } catch { /* ignore */ }

    return () => { cancelled = true; };
  }, [slug, token, bookingId]);

  const clean = domain.toLowerCase().trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const valid = DOMAIN_RE.test(clean);

  async function connect() {
    if (!valid || busy) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/${slug}/agent/custom-domain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, bookingId, domain: clean }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.assign(data.url); // off to Stripe for the setup fee
        return;
      }
      if (data.ok) {
        setCurrent(data.customDomain || { domain: clean, status: "pending_setup" });
        setDomain("");
        setMsg("");
      } else {
        setMsg(data.error || "Couldn't connect that domain.");
      }
    } catch {
      setMsg("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    if (!window.confirm("Remove this domain request? If you already paid the setup fee, contact your photographer about a refund.")) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/${slug}/agent/custom-domain`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, bookingId }),
      });
      const data = await res.json();
      if (data.ok) { setCurrent(null); setJustPaid(false); }
      else setMsg(data.error || "Couldn't remove the domain.");
    } catch {
      setMsg("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputCls = "w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#3486cf]/25 focus:border-[#3486cf]/40";
  const feeLabel = fee.enabled ? `$${fee.amount}` : null;

  // ---- Connected / pending states -----------------------------------------
  if (current?.domain) {
    const live = current.verified;
    const awaitingPayment = current.status === "pending_payment" && !current.paid;
    return (
      <div className="bg-white border border-gray-200 rounded-xl p-5 mb-3.5">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-2">Custom domain</p>

        {live ? (
          <div className="rounded-lg bg-green-50 border border-green-100 px-4 py-3">
            <p className="text-sm font-medium text-green-800">{current.domain} is connected and live.</p>
            <a href={`https://${current.domain}`} target="_blank" rel="noopener noreferrer"
              className="text-xs text-green-700 underline mt-0.5 inline-block">Open site ↗</a>
          </div>
        ) : awaitingPayment ? (
          <div className="rounded-lg bg-amber-50 border border-amber-100 px-4 py-3">
            <p className="text-sm font-medium text-amber-900">Payment not completed for {current.domain}.</p>
            <p className="text-xs text-amber-800 mt-1">Your domain won’t be connected until the one-time setup fee is paid. You can try again or remove the request.</p>
          </div>
        ) : (
          <div className="rounded-lg bg-blue-50 border border-blue-100 px-4 py-3">
            <p className="text-sm font-medium text-blue-900">
              {justPaid ? "Payment received — thank you! " : ""}{current.domain} is queued for setup.
            </p>
            <p className="text-xs text-blue-800 mt-1">
              Our team is connecting your domain to this property website. You’ll be notified once it’s live — this usually takes 1–2 business days. The domain itself stays registered in your own registrar account.
            </p>
          </div>
        )}

        {!live && (
          <div className="mt-3 flex items-center gap-3">
            {awaitingPayment && (
              <button type="button" onClick={() => { setCurrent(null); setDomain(current.domain); }}
                disabled={busy}
                className="text-sm font-medium text-[#3486cf] hover:underline disabled:opacity-50">
                Try again
              </button>
            )}
            <button type="button" onClick={remove} disabled={busy}
              className="text-sm text-gray-500 hover:text-red-600 disabled:opacity-50">
              Remove
            </button>
          </div>
        )}
        {msg && <p className="text-xs text-red-600 mt-2">{msg}</p>}
      </div>
    );
  }

  // ---- Entry / connect state ------------------------------------------------
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5 mb-3.5">
      <p className="text-xs text-gray-400 uppercase tracking-wide mb-1">Custom domain</p>
      <p className="text-sm text-gray-500 mb-4 leading-snug">
        Connect a domain you already own (like <span className="font-medium text-gray-700">listings.yourbrokerage.com</span>) to this property website, instead of the default link.
      </p>

      <label className="block text-xs font-medium text-gray-500 mb-1">Your domain</label>
      <input
        className={inputCls}
        value={domain}
        placeholder="listings.yourbrokerage.com"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(e) => setDomain(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") connect(); }}
      />
      {domain && !valid && (
        <p className="text-xs text-amber-600 mt-1">Enter a valid domain, e.g. listings.yourbrokerage.com</p>
      )}

      {fee.enabled && (
        <div className="mt-3 rounded-lg bg-gray-50 border border-gray-100 px-4 py-3">
          <p className="text-sm text-gray-800">
            <span className="font-semibold">One-time {feeLabel} setup fee.</span> This covers connecting and
            configuring a domain you already own to this website.
          </p>
          <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
            It is <span className="font-medium">not</span> a charge to buy or register a domain — you must
            already own it. Domains are purchased separately from a third-party registrar.
          </p>
        </div>
      )}

      <div className="mt-3 rounded-lg bg-blue-50/60 border border-blue-100 px-4 py-2.5">
        <p className="text-xs text-blue-900 leading-relaxed">
          <span className="font-medium">Don’t have a domain yet?</span> Buy one from a third-party registrar
          such as GoDaddy, Namecheap, or Cloudflare, then come back and add it here.
        </p>
      </div>

      <button
        type="button"
        onClick={connect}
        disabled={!valid || busy}
        className="mt-4 w-full h-11 rounded-lg bg-[#3486cf] text-white text-sm font-semibold hover:bg-[#2b73b4] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        {busy ? "Starting…" : fee.enabled ? `Connect domain — ${feeLabel} one-time setup` : "Connect domain"}
      </button>

      <p className="text-[11px] text-gray-400 mt-2 leading-relaxed">
        After you add it, we’ll finish connecting your domain and email you when it’s live. You keep full
        ownership of your domain at your registrar.
      </p>

      {msg && <p className="text-xs text-red-600 mt-2">{msg}</p>}
    </div>
  );
}
