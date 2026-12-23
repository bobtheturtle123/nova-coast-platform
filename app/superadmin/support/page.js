"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authedFetch, Spinner, fmtNum } from "@/app/superadmin/_ui";
import { SUPPORT_HEADER } from "@/lib/supportSession";

// ─── Read-only Support Mode viewer ────────────────────────────────────────────
// Reconstructs, strictly READ-ONLY, what one business or one agent sees — so the
// Platform Owner can answer a support question without impersonating anyone.
// There is no write path on this page; every data read goes through the GET-only
// /support/view endpoint, scoped to the single tenant the session names. A fixed
// amber banner, a live countdown, and an auto-exit at expiry keep the frame
// visible the whole time. See lib/supportSession.js for the enforcement model.

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";
}
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const STATUS_CHIP = {
  registered: "bg-green-100 text-green-700 border-green-200",
  invited: "bg-amber-100 text-amber-700 border-amber-200",
  "contact-only": "bg-gray-100 text-gray-500 border-gray-300",
};
function StatusChip({ status }) {
  if (!status) return null;
  const label = status === "contact-only" ? "Contact only" : status.charAt(0).toUpperCase() + status.slice(1);
  return <span className={`inline-block px-2 py-0.5 rounded-sm text-[11px] border ${STATUS_CHIP[status] || STATUS_CHIP["contact-only"]}`}>{label}</span>;
}

// A visible, non-functional marker that stands where a real control would be, so
// the owner sees the shape of the user's screen but can take no action.
function DisabledNote({ children }) {
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[11px] bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed select-none" title="Disabled in Support Mode">
      <span>🔒</span>{children}
    </span>
  );
}

export default function SupportModePage() {
  const router = useRouter();

  const [session, setSession] = useState(null);   // { sessionId, mode, businessName, agentEmail, expiresAt, ... }
  const [view, setView] = useState(null);          // perspective data from /support/view
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const exitingRef = useRef(false);

  // Resolve the active session: prefer the ?session= hint, else ask the server
  // for the caller's current one.
  const loadSession = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await authedFetch("/api/superadmin/support");
      const json = await res.json();
      if (!res.ok) { setError(json?.error || "Could not load Support Mode."); setLoading(false); return; }
      if (!json.session) { setError("No active Support Mode session. Start one from Accounts."); setLoading(false); return; }
      setSession(json.session);
    } catch (e) { setError(e.message); setLoading(false); }
  }, []);

  useEffect(() => { loadSession(); }, [loadSession]);

  // Once we have a session, pull its read-only perspective data.
  const loadView = useCallback(async (sess) => {
    try {
      const res = await authedFetch("/api/superadmin/support/view", { headers: { [SUPPORT_HEADER]: sess.sessionId } });
      const json = await res.json();
      if (!res.ok) {
        if (json?.expired) { doExit(true); return; }
        setError(json?.error || "Could not load this view.");
      } else setView(json);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (session) loadView(session); }, [session, loadView]);

  // Live countdown → auto-exit at expiry.
  useEffect(() => {
    if (!session?.expiresAt) return;
    const exp = new Date(session.expiresAt).getTime();
    const tick = () => {
      const left = exp - Date.now();
      setRemaining(left);
      if (left <= 0) doExit(true);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  async function doExit(auto = false) {
    if (exitingRef.current) return;
    exitingRef.current = true;
    try {
      if (session?.sessionId) {
        await authedFetch("/api/superadmin/support", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: session.sessionId }),
        });
      }
    } catch { /* best-effort — expiry is server-authoritative regardless */ }
    router.push("/superadmin/accounts");
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  if (loading && !view) return <div className="p-8"><Spinner /></div>;

  if (error && !session) {
    return (
      <div className="p-8 max-w-lg">
        <div className="bg-red-50 border border-red-200 rounded-lg p-5">
          <p className="text-sm text-red-700">{error}</p>
          <button onClick={() => router.push("/superadmin/accounts")} className="mt-4 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#3486cf] hover:opacity-90">
            Back to Accounts
          </button>
        </div>
      </div>
    );
  }

  const isAgent = session?.mode === "agent";

  return (
    <div className="pb-16">
      {/* Persistent amber Support Mode banner */}
      <div className="sticky top-0 z-30 bg-amber-400 text-amber-950 border-b border-amber-500 shadow-sm">
        <div className="px-6 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-bold text-sm tracking-wide">⚠ SUPPORT MODE — READ ONLY</span>
          <span className="text-sm">
            Viewing <strong>{session?.businessName}</strong>
            {isAgent && session?.agentEmail ? <> as <strong>{session.agentEmail}</strong></> : null}
          </span>
          <span className="ml-auto flex items-center gap-3">
            <span className="text-sm tabular-nums" title="Session auto-expires">⏱ {fmtClock(remaining)}</span>
            <button onClick={() => doExit(false)}
              className="px-3 py-1 rounded-sm text-xs font-semibold bg-amber-950 text-amber-50 hover:bg-amber-900">
              Exit Support Mode
            </button>
          </span>
        </div>
      </div>

      <div className="p-6 md:p-8 max-w-5xl">
        <p className="text-xs text-gray-400 mb-6">
          This is a read-only reconstruction. No action here changes data, sends email, or exposes credentials,
          and nothing crosses outside this one business.
        </p>

        {error && view && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-6 text-sm text-amber-700">{error}</div>
        )}

        {view && !isAgent && <BusinessView view={view} />}
        {view && isAgent && <AgentView view={view} />}
      </div>
    </div>
  );
}

function Card({ title, children, right }) {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5 mb-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-display text-lg text-gray-800">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value }) {
  return (
    <div className="bg-gray-50 border border-gray-100 rounded-lg px-4 py-3">
      <div className="text-xl font-bold text-gray-800">{fmtNum(value)}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}

function BusinessView({ view }) {
  const b = view.business || {};
  const c = b.counts || {};
  return (
    <>
      <Card title="Business profile" right={<DisabledNote>Edit business</DisabledNote>}>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <Row k="Business name" v={b.businessName} />
          <Row k="Owner" v={b.ownerName} />
          <Row k="Contact email" v={b.email} />
          <Row k="Plan" v={b.planLabel || b.plan} />
          <Row k="Subscription" v={b.subscriptionStatus} />
          <Row k="Classification" v={b.classification} />
          <Row k="Paying" v={b.paying ? "Yes" : "No"} />
          <Row k="Created" v={fmtDate(b.createdAt)} />
        </dl>
      </Card>

      <Card title="At a glance">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Team members" value={c.users} />
          <Stat label="Bookings" value={c.bookings} />
          <Stat label="Galleries" value={c.galleries} />
          <Stat label="Customers" value={c.customers} />
        </div>
      </Card>

      <Card title="Recent bookings" right={<DisabledNote>New booking</DisabledNote>}>
        <SimpleTable
          cols={["Property", "Client", "Status", "Date"]}
          rows={(view.recentBookings || []).map((bk) => [bk.address || "—", bk.client || "—", bk.status || "—", fmtDate(bk.at)])}
          empty="No bookings."
        />
      </Card>

      <Card title="Team">
        <SimpleTable
          cols={["Name", "Role", "Active"]}
          rows={(view.team || []).map((m) => [m.name || "—", m.role || "—", m.active ? "Yes" : "No"])}
          empty="No team members."
        />
      </Card>
    </>
  );
}

function AgentView({ view }) {
  const a = view.agent || {};
  const c = a.counts || {};
  return (
    <>
      <Card title="Agent profile" right={<StatusChip status={a.portalStatus} />}>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <Row k="Name" v={a.name} />
          <Row k="Email" v={a.email} />
          <Row k="Phone" v={a.phone} />
          <Row k="Company" v={a.company} />
          <Row k="At business" v={view.businessName} />
          {Array.isArray(a.secondaryEmails) && a.secondaryEmails.length > 0 && (
            <Row k="Also seen as" v={a.secondaryEmails.join(", ")} />
          )}
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <DisabledNote>Resend invitation</DisabledNote>
          <DisabledNote>Send password reset</DisabledNote>
          <DisabledNote>Suspend access</DisabledNote>
        </div>
      </Card>

      <Card title="At a glance">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Bookings" value={c.bookings} />
          <Stat label="Galleries" value={c.galleries} />
        </div>
      </Card>

      <Card title="Bookings" right={<DisabledNote>Download</DisabledNote>}>
        <SimpleTable
          cols={["Property", "Status", "Date"]}
          rows={(view.bookings || []).map((bk) => [bk.address || "—", bk.status || "—", fmtDate(bk.at)])}
          empty="No bookings for this agent in this business."
        />
      </Card>

      <Card title="Galleries" right={<DisabledNote>Download</DisabledNote>}>
        <SimpleTable
          cols={["Title", "Status", "Date"]}
          rows={(view.galleries || []).map((g) => [g.title || "—", g.status || "—", fmtDate(g.at)])}
          empty="No galleries for this agent in this business."
        />
      </Card>
    </>
  );
}

function Row({ k, v }) {
  return (
    <div className="flex justify-between gap-4 border-b border-gray-50 py-1">
      <dt className="text-gray-400">{k}</dt>
      <dd className="text-gray-800 text-right">{v || "—"}</dd>
    </div>
  );
}

function SimpleTable({ cols, rows, empty }) {
  if (!rows || rows.length === 0) return <p className="text-sm text-gray-400">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-gray-400 border-b border-gray-100">
            {cols.map((c) => <th key={c} className="font-normal py-2 pr-4">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-50">
              {r.map((cell, j) => <td key={j} className="py-2 pr-4 text-gray-700">{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
