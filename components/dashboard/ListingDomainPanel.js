"use client";

import { useState, useEffect, useCallback } from "react";
import { auth } from "@/lib/firebase";

/**
 * Aryeo-style "buy a custom domain for this property website" panel.
 * Search → price → registrant contact → Stripe Checkout (at cost). The domain
 * is registered through the platform's Vercel account, so it auto-connects with
 * NO DNS step. Gated: shows a clear "not enabled yet" note until the platform
 * admin finishes setup (VERCEL_TOKEN), but availability search still works.
 */
export default function ListingDomainPanel({ listingId, tenantSlug }) {
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(null); // {domain, verified, ...}
  const [prefill, setPrefill] = useState(null);

  const [query, setQuery] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(null); // {domain, available, price, ...}
  const [error, setError] = useState("");

  const [showContact, setShowContact] = useState(false);
  const [contact, setContact] = useState({
    firstName: "", lastName: "", email: "", phone: "",
    address1: "", city: "", state: "", zip: "", country: "US", companyName: "",
  });
  const [buying, setBuying] = useState(false);

  const token = useCallback(async () => {
    const u = auth.currentUser;
    if (!u) throw new Error("Not signed in");
    return u.getIdToken();
  }, []);

  const base = `/api/dashboard/listings/${listingId}/domain`;

  // Load current status + prefill
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const t = await token();
        const res = await fetch(base, { headers: { Authorization: `Bearer ${t}` } });
        const data = await res.json();
        if (!alive) return;
        setConfigured(!!data.configured);
        setConnected(data.forThisListing || null);
        if (data.prefill) {
          setPrefill(data.prefill);
          setContact((c) => ({ ...c, ...data.prefill }));
        }
      } catch {
        /* non-fatal */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  async function check(e) {
    e?.preventDefault?.();
    const domain = query.toLowerCase().trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!domain) return;
    setChecking(true);
    setError("");
    setResult(null);
    setShowContact(false);
    try {
      const t = await token();
      const res = await fetch(`${base}?check=${encodeURIComponent(domain)}`, {
        headers: { Authorization: `Bearer ${t}` },
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Could not check that domain."); return; }
      setConfigured(!!data.configured);
      setResult(data);
    } catch {
      setError("Could not check that domain. Try again.");
    } finally {
      setChecking(false);
    }
  }

  async function buy() {
    setBuying(true);
    setError("");
    try {
      const t = await token();
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ domain: result.domain, years: 1, contact }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fields?.length) {
          setError("Please complete: " + data.fields.join(", "));
        } else {
          setError(data.error || "Could not start checkout.");
        }
        return;
      }
      if (data.url) { window.location.href = data.url; return; }
      setError("Could not start checkout.");
    } catch {
      setError("Could not start checkout. Try again.");
    } finally {
      setBuying(false);
    }
  }

  const fmt = (n) =>
    typeof n === "number" ? `$${n.toFixed(2)}` : "—";

  const setC = (k) => (e) => setContact((c) => ({ ...c, [k]: e.target.value }));

  return (
    <div className="card">
      <h3 className="font-display text-[#3486cf] text-base mb-1">Buy a Custom Domain</h3>
      <p className="text-xs text-gray-400 mb-4">
        Give this property website its own domain (e.g.{" "}
        <code className="bg-gray-100 px-1 rounded">123mainst.com</code>). Search, buy it at cost,
        and it connects automatically — no DNS setup. Valid 1 year; renew by contacting your studio.
      </p>

      {loading ? (
        <p className="text-xs text-gray-400">Loading…</p>
      ) : connected ? (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4">
          <p className="text-sm font-medium text-green-800">
            Connected: <span className="font-mono">{connected.domain}</span>
          </p>
          <p className="text-xs text-green-700 mt-1">
            {connected.verified
              ? "Live and serving this property website."
              : "Connecting… SSL and DNS finish automatically within a few minutes."}
          </p>
          <a
            href={`https://${connected.domain}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-[#3486cf] underline underline-offset-2 hover:opacity-70 mt-2 inline-block"
          >
            Open {connected.domain} →
          </a>
        </div>
      ) : (
        <>
          <form onSubmit={check} className="flex items-center gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="input-field flex-1"
              placeholder="search a domain, e.g. 123mainst.com"
            />
            <button
              type="submit"
              disabled={checking || !query.trim()}
              className="btn-primary px-5 py-2.5 whitespace-nowrap disabled:opacity-50"
            >
              {checking ? "Checking…" : "Check"}
            </button>
          </form>

          {error && <p className="text-xs text-red-500 mt-2">{error}</p>}

          {result && (
            <div className="mt-3">
              {result.available ? (
                <div className="rounded-xl border border-gray-200 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-gray-800 font-mono">{result.domain}</p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {fmt(result.price)} / year
                        {result.premium ? " · premium" : ""}
                        {typeof result.renewalPrice === "number" &&
                          result.renewalPrice !== result.price &&
                          ` · renews ${fmt(result.renewalPrice)}`}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-green-600">Available</span>
                  </div>

                  {!configured ? (
                    <p className="text-xs text-amber-600 mt-3 border-t border-gray-100 pt-3">
                      Domain purchasing isn't enabled on your platform yet. Please contact your
                      platform admin to finish setup — then you can buy this domain here.
                    </p>
                  ) : !showContact ? (
                    <button
                      type="button"
                      onClick={() => setShowContact(true)}
                      className="btn-primary px-5 py-2.5 mt-3"
                    >
                      Buy for {fmt(result.price)}
                    </button>
                  ) : (
                    <div className="mt-4 border-t border-gray-100 pt-4">
                      <p className="text-xs text-gray-500 mb-3">
                        Registrant contact (required by ICANN for every domain). We've prefilled
                        what we could from your account.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <input className="input-field" placeholder="First name" value={contact.firstName} onChange={setC("firstName")} />
                        <input className="input-field" placeholder="Last name" value={contact.lastName} onChange={setC("lastName")} />
                        <input className="input-field" placeholder="Email" value={contact.email} onChange={setC("email")} />
                        <input className="input-field" placeholder="Phone (e.g. 619-555-0123)" value={contact.phone} onChange={setC("phone")} />
                        <input className="input-field col-span-2" placeholder="Street address" value={contact.address1} onChange={setC("address1")} />
                        <input className="input-field" placeholder="City" value={contact.city} onChange={setC("city")} />
                        <input className="input-field" placeholder="State (e.g. CA)" value={contact.state} onChange={setC("state")} />
                        <input className="input-field" placeholder="ZIP" value={contact.zip} onChange={setC("zip")} />
                        <input className="input-field" placeholder="Country (e.g. US)" value={contact.country} onChange={setC("country")} />
                      </div>
                      <p className="text-[11px] text-gray-400 mt-3">
                        You'll pay {fmt(result.price)} (at cost, non-refundable). The domain is valid
                        for 1 year and connects automatically — no DNS setup needed.
                      </p>
                      <div className="flex items-center gap-3 mt-3">
                        <button
                          type="button"
                          onClick={buy}
                          disabled={buying}
                          className="btn-primary px-6 py-2.5 disabled:opacity-50"
                        >
                          {buying ? "Starting checkout…" : `Continue to Payment · ${fmt(result.price)}`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowContact(false)}
                          className="text-xs text-gray-400 hover:text-gray-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-gray-200 p-4">
                  <p className="text-sm text-gray-700 font-mono">{result.domain}</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {result.reason === "in_use"
                      ? "Already connected to another account."
                      : "Not available. Try another name."}
                  </p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
