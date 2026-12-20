"use client";

import { useEffect, useState, useCallback } from "react";
import { auth } from "@/lib/firebase";

// ─────────────────────────────────────────────────────────────────────────────
// SETTINGS → PAYMENTS  (spec §7/§10)
// Connection status, business name, payments/payouts, verification, descriptor,
// branding and Dashboard access for the tenant's client-payment account — plus
// owner-only migration controls. Self-contained so it never touches the large
// settings page. Nothing here is tenant-specific or hardcoded to any business.
// ─────────────────────────────────────────────────────────────────────────────

const CSS = `
.pay-wrap{ max-width:860px; margin:0 auto; padding:24px 16px 80px; color:#0F172A; }
.pay-h1{ font-size:24px; font-weight:700; margin:0 0 4px; }
.pay-sub{ color:#64748B; font-size:14px; margin:0 0 24px; }
.pay-card{ border:1px solid #E9ECF0; border-radius:14px; background:#fff; padding:20px; margin-bottom:16px; }
.pay-card h2{ font-size:16px; font-weight:700; margin:0 0 12px; }
.pay-row{ display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-top:1px solid #F1F5F9; gap:16px; }
.pay-row:first-of-type{ border-top:0; }
.pay-row .lbl{ color:#475569; font-size:13px; }
.pay-row .val{ font-size:13px; font-weight:600; text-align:right; }
.pay-pill{ display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:600; padding:3px 10px; border-radius:999px; }
.pay-ok{ background:#ECFDF5; color:#047857; }
.pay-warn{ background:#FFF7ED; color:#B45309; }
.pay-bad{ background:#FEF2F2; color:#B91C1C; }
.pay-muted{ background:#F1F5F9; color:#475569; }
.pay-actions{ display:flex; flex-wrap:wrap; gap:10px; margin-top:16px; }
.pay-btn{ border:1px solid #C7D2E8; background:#fff; color:#1E293B; border-radius:10px; padding:9px 16px; font-size:13px; font-weight:600; cursor:pointer; }
.pay-btn.primary{ background:#1E293B; color:#fff; border-color:#1E293B; }
.pay-btn:disabled{ opacity:.5; cursor:not-allowed; }
.pay-note{ font-size:12px; color:#64748B; margin-top:10px; line-height:1.5; }
.pay-err{ background:#FEF2F2; color:#B91C1C; border:1px solid #FECACA; border-radius:10px; padding:10px 14px; font-size:13px; margin-bottom:16px; }
.pay-info{ background:#EFF6FF; color:#1E40AF; border:1px solid #BFDBFE; border-radius:10px; padding:10px 14px; font-size:13px; margin-bottom:16px; }
`;

function Pill({ ok, warn, children }) {
  const cls = ok ? "pay-ok" : warn ? "pay-warn" : "pay-bad";
  return <span className={`pay-pill ${cls}`}>{children}</span>;
}

export default function PaymentsSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [role, setRole] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);

  const token = useCallback(async () => {
    const u = auth.currentUser;
    if (!u) throw new Error("Not signed in");
    const res = await u.getIdTokenResult();
    setRole(res.claims.role || (res.claims.memberId ? "member" : "owner"));
    return res.token;
  }, []);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const t = await token();
      const r = await fetch("/api/dashboard/payments/status", { headers: { Authorization: `Bearer ${t}` } });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Could not load payment status");
      setStatus(data);
    } catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => {
    const unsub = auth.onAuthStateChanged((u) => { if (u) load(); else setLoading(false); });
    return () => unsub();
  }, [load]);

  const migrate = useCallback(async (action) => {
    setErr(null); setNotice(null); setBusy(action);
    try {
      const t = await token();
      const r = await fetch("/api/dashboard/payments/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ action }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Action failed");
      if (data.onboardingUrl) { window.open(data.onboardingUrl, "_blank", "noopener"); setNotice("Stripe onboarding opened in a new tab. Finish there, then choose “Refresh verification.”"); }
      else setNotice("Updated.");
      await load();
    } catch (e) { setErr(e.message); }
    finally { setBusy(""); }
  }, [token, load]);

  if (loading) return (<><style>{CSS}</style><div className="pay-wrap"><p className="pay-sub">Loading payment settings…</p></div></>);

  const isOwner = role === "owner";
  const acct = status?.account;
  const mig = status?.migration;

  return (
    <>
      <style>{CSS}</style>
      <div className="pay-wrap">
        <h1 className="pay-h1">Payments</h1>
        <p className="pay-sub">How your business accepts client payments and appears on receipts and bank statements.</p>

        {err && <div className="pay-err">{err}</div>}
        {notice && <div className="pay-info">{notice}</div>}

        {!status?.connected ? (
          <div className="pay-card">
            <h2>Connect your payment account</h2>
            <p className="pay-note">You haven’t connected a payment account yet. Connect one to accept online deposits and payments from your clients.</p>
            <div className="pay-actions">
              {isOwner
                ? <button className="pay-btn primary" disabled={busy === "connect-direct"} onClick={() => migrate("connect-direct")}>{busy === "connect-direct" ? "Starting…" : "Connect Stripe"}</button>
                : <span className="pay-note">Ask the account owner to connect a payment account.</span>}
            </div>
          </div>
        ) : (
          <>
            <div className="pay-card">
              <h2>Connection status</h2>
              <div className="pay-row">
                <span className="lbl">Account connected</span>
                <span className="val"><Pill ok={status.connected}>{status.connected ? "Connected" : "Not connected"}</Pill></span>
              </div>
              <div className="pay-row">
                <span className="lbl">Business name on receipts</span>
                <span className="val">{acct?.businessName || status.tenantBusinessName || "—"}</span>
              </div>
              <div className="pay-row">
                <span className="lbl">Statement descriptor (bank statements)</span>
                <span className="val">{acct?.statementDescriptor || "—"}</span>
              </div>
              <div className="pay-row">
                <span className="lbl">Accept payments</span>
                <span className="val"><Pill ok={acct?.paymentsEnabled} warn={!acct?.paymentsEnabled}>{acct?.paymentsEnabled ? "Enabled" : "Not yet"}</Pill></span>
              </div>
              <div className="pay-row">
                <span className="lbl">Receive payouts</span>
                <span className="val"><Pill ok={acct?.payoutsEnabled} warn={!acct?.payoutsEnabled}>{acct?.payoutsEnabled ? "Enabled" : "Not yet"}</Pill></span>
              </div>
              <div className="pay-row">
                <span className="lbl">Verification</span>
                <span className="val">
                  {acct?.ready
                    ? <Pill ok>Verified</Pill>
                    : <Pill warn>{acct?.requirementsDue ? `${acct.requirementsDue} item(s) needed` : (acct?.disabledReason || "Action needed")}</Pill>}
                </span>
              </div>
              <div className="pay-row">
                <span className="lbl">Stripe Dashboard access</span>
                <span className="val">{acct?.dashboardType === "full" ? "Full dashboard" : acct?.dashboardType === "express" ? "Express dashboard" : (acct?.dashboardType || "—")}</span>
              </div>

              <div className="pay-actions">
                {!acct?.ready && isOwner && (
                  <button className="pay-btn primary" disabled={busy === "connect-direct"} onClick={() => migrate("connect-direct")}>Complete verification</button>
                )}
                <a className="pay-btn" href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer">Manage Stripe account</a>
                <a className="pay-btn" href="/dashboard/settings?section=branding">Review payment branding</a>
              </div>
              <p className="pay-note">Your logo, business name and brand color appear on every receipt. Update them under Branding.</p>
            </div>

            {isOwner && (
              <div className="pay-card">
                <h2>Payment routing (advanced)</h2>
                <div className="pay-row">
                  <span className="lbl">New bookings currently charge via</span>
                  <span className="val">{status.activeArchitecture === "direct" ? "Direct (your business is merchant of record)" : "Platform (KyoriaOS is merchant of record)"}</span>
                </div>
                <div className="pay-row">
                  <span className="lbl">Migration state</span>
                  <span className="val"><Pill ok={mig?.state === "direct_enabled"} warn={mig?.state !== "direct_enabled"}>{String(mig?.state || "legacy").replace(/_/g, " ")}</Pill></span>
                </div>
                {status.directAccount && (
                  <div className="pay-row">
                    <span className="lbl">Direct account verified</span>
                    <span className="val"><Pill ok={status.directAccount.ready} warn={!status.directAccount.ready}>{status.directAccount.ready ? "Yes" : "In progress"}</Pill></span>
                  </div>
                )}
                <div className="pay-actions">
                  {mig?.state !== "direct_enabled" && (
                    <>
                      <button className="pay-btn" disabled={busy === "connect-direct"} onClick={() => migrate("connect-direct")}>{status.directAccountId ? "Continue setup" : "Set up direct payments"}</button>
                      {status.directAccountId && <button className="pay-btn" disabled={busy === "refresh-eligibility"} onClick={() => migrate("refresh-eligibility")}>Refresh verification</button>}
                      {status.directAccountId && <button className="pay-btn primary" disabled={busy === "enable"} onClick={() => migrate("enable")}>Enable direct payments</button>}
                    </>
                  )}
                  {mig?.state === "direct_enabled" && (
                    <button className="pay-btn" disabled={busy === "rollback"} onClick={() => migrate("rollback")}>Roll back to platform</button>
                  )}
                </div>
                <p className="pay-note">
                  Direct payments make <strong>your</strong> business the merchant of record — your name shows on bank statements and receipts, and you manage refunds and disputes. Existing bookings always keep the method they were created with. Enabling requires platform approval; if it’s unavailable, the switch stays off and nothing is rerouted.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
