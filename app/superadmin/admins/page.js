"use client";

import { useEffect, useState, useCallback } from "react";
import { auth } from "@/lib/firebase";
import {
  ASSIGNABLE_ROLES,
  ROLE_LABELS,
  CAPABILITIES,
  isReservedCap,
  defaultCapsForRole,
} from "@/lib/adminRoles";

// Non-reserved capabilities are the only ones that can be overridden in the UI.
const OVERRIDABLE_CAPS = CAPABILITIES.filter((c) => !isReservedCap(c.key));

async function authedFetch(path, opts = {}) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(path, {
    ...opts,
    headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export default function SuperadminAdminsPage() {
  const [loading, setLoading]   = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [admins, setAdmins]     = useState([]);
  const [invites, setInvites]   = useState([]);
  const [err, setErr]           = useState(null);
  const [busy, setBusy]         = useState(false);

  // Invite form
  const [invEmail, setInvEmail] = useState("");
  const [invRole, setInvRole]   = useState("support");
  const [invOverrides, setInvOverrides] = useState({});
  const [invNote, setInvNote]   = useState(null);

  // Audit drawer
  const [auditFor, setAuditFor] = useState(null); // {uid,email}
  const [auditData, setAuditData] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { ok, status, data } = await authedFetch("/api/superadmin/admins");
    if (!ok) {
      if (status === 403) setForbidden(true);
      else setErr(data?.error || "Failed to load.");
      setLoading(false);
      return;
    }
    setAdmins(data.admins || []);
    setInvites(data.invites || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    const unsub = auth.onAuthStateChanged((u) => { if (u) load(); });
    return unsub;
  }, [load]);

  async function sendInvite(e) {
    e.preventDefault();
    setBusy(true); setInvNote(null); setErr(null);
    const { ok, data } = await authedFetch("/api/superadmin/admins", {
      method: "POST",
      body: JSON.stringify({ email: invEmail, role: invRole, customPermissions: invOverrides }),
    });
    setBusy(false);
    if (!ok) { setInvNote({ type: "error", msg: data?.error || "Invite failed." }); return; }
    setInvNote({
      type: "ok",
      msg: data.emailSent
        ? `Invitation sent to ${invEmail}.`
        : `Invite created, but the email could not be sent (${data.emailError || "unknown"}). They can still activate by signing in with that email.`,
    });
    setInvEmail(""); setInvOverrides({});
    load();
  }

  async function patchAdmin(uid, patch) {
    setBusy(true); setErr(null);
    const { ok, data } = await authedFetch(`/api/superadmin/admins/${uid}`, {
      method: "PATCH", body: JSON.stringify(patch),
    });
    setBusy(false);
    if (!ok) { setErr(data?.error || "Update failed."); return; }
    load();
  }

  async function revokeAdmin(uid, email) {
    if (!confirm(`Revoke all admin access for ${email}? They will be signed out of admin tools on their next request.`)) return;
    setBusy(true); setErr(null);
    const { ok, data } = await authedFetch(`/api/superadmin/admins/${uid}`, { method: "DELETE" });
    setBusy(false);
    if (!ok) { setErr(data?.error || "Revoke failed."); return; }
    load();
  }

  async function openAudit(a) {
    setAuditFor({ uid: a.uid, email: a.email });
    setAuditData(null);
    const { ok, data } = await authedFetch(`/api/superadmin/admins/${a.uid}/audit`);
    setAuditData(ok ? data : { error: data?.error || "Failed to load history." });
  }

  if (forbidden) {
    return (
      <div className="p-8 max-w-lg">
        <h1 className="font-display text-2xl text-[#3486cf] mb-3">Administrators</h1>
        <div className="bg-amber-50 border border-amber-200 rounded-sm p-4 text-sm text-amber-800">
          You don't have access to administrator management. Only the Platform Owner can manage administrators.
        </div>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-4xl">
      <h1 className="font-display text-2xl text-[#3486cf] mb-1">Administrators</h1>
      <p className="text-sm text-gray-500 mb-6">Invite employees, assign roles, customize permissions, and review access. Owner-only.</p>

      {err && <div className="mb-4 bg-red-50 border border-red-200 rounded-sm p-3 text-sm text-red-700">{err}</div>}

      {/* Invite form */}
      <form onSubmit={sendInvite} className="bg-white border border-gray-200 rounded-sm p-5 mb-8">
        <h2 className="text-sm font-semibold text-gray-700 mb-3">Invite an administrator</h2>
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs text-gray-500 mb-1">Email</label>
            <input type="email" required value={invEmail} onChange={(e) => setInvEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full border border-gray-300 rounded-sm px-3 py-2 text-sm" />
          </div>
          <div className="min-w-[200px]">
            <label className="block text-xs text-gray-500 mb-1">Role</label>
            <select value={invRole} onChange={(e) => { setInvRole(e.target.value); setInvOverrides({}); }}
              className="w-full border border-gray-300 rounded-sm px-3 py-2 text-sm bg-white">
              {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
          </div>
          <button type="submit" disabled={busy}
            className="bg-[#3486cf] text-white text-sm px-5 py-2 rounded-sm hover:bg-[#2b6fac] disabled:opacity-50">
            {busy ? "Sending…" : "Send invite"}
          </button>
        </div>

        <OverrideEditor role={invRole} overrides={invOverrides} onChange={setInvOverrides} />

        {invNote && (
          <p className={`mt-3 text-sm ${invNote.type === "ok" ? "text-green-700" : "text-red-700"}`}>{invNote.msg}</p>
        )}
      </form>

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
        </div>
      ) : (
        <>
          {/* Active / managed admins */}
          <h2 className="text-sm font-semibold text-gray-700 mb-2">Administrators ({admins.length})</h2>
          <div className="bg-white border border-gray-200 rounded-sm divide-y divide-gray-50 mb-8">
            {admins.map((a) => (
              <AdminRow key={a.uid} a={a} busy={busy}
                onRole={(role) => patchAdmin(a.uid, { role })}
                onToggleStatus={() => patchAdmin(a.uid, { status: a.status === "active" ? "suspended" : "active" })}
                onOverrides={(ov) => patchAdmin(a.uid, { customPermissions: ov })}
                onRevoke={() => revokeAdmin(a.uid, a.email)}
                onAudit={() => openAudit(a)} />
            ))}
            {admins.length === 0 && <div className="p-8 text-center text-gray-400 text-sm">No administrators yet.</div>}
          </div>

          {/* Pending invites */}
          <h2 className="text-sm font-semibold text-gray-700 mb-2">Pending invites ({invites.length})</h2>
          <div className="bg-white border border-gray-200 rounded-sm divide-y divide-gray-50">
            {invites.map((i) => (
              <div key={i.id} className="px-6 py-4 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm text-gray-800">{i.email}</p>
                  <p className="text-xs text-gray-400">{i.roleLabel} · invited by {i.createdByEmail || "—"}</p>
                </div>
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">pending</span>
              </div>
            ))}
            {invites.length === 0 && <div className="p-8 text-center text-gray-400 text-sm">No pending invites.</div>}
          </div>
        </>
      )}

      {auditFor && (
        <AuditDrawer who={auditFor} data={auditData} onClose={() => setAuditFor(null)} />
      )}
    </div>
  );
}

function AdminRow({ a, busy, onRole, onToggleStatus, onOverrides, onRevoke, onAudit }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-6 py-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-gray-800 truncate">{a.email}{a.isOwner && <span className="ml-2 text-xs text-[#3486cf]">(Owner)</span>}</p>
          <p className="text-xs text-gray-400">
            {a.roleLabel} · last active {a.lastActiveAt ? new Date(a.lastActiveAt).toLocaleDateString() : "—"}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
            a.status === "active" ? "bg-green-50 text-green-700" :
            a.status === "suspended" ? "bg-amber-50 text-amber-700" : "bg-gray-100 text-gray-500"}`}>
            {a.status}
          </span>
          {!a.isOwner && (
            <>
              <select value={a.role} disabled={busy} onChange={(e) => onRole(e.target.value)}
                className="text-xs border border-gray-300 rounded-sm px-2 py-1 bg-white">
                {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
              <button onClick={() => setOpen((v) => !v)} className="text-xs text-gray-500 hover:text-[#3486cf]">Permissions</button>
              <button onClick={onToggleStatus} disabled={busy} className="text-xs text-amber-600 hover:underline">
                {a.status === "active" ? "Suspend" : "Reactivate"}
              </button>
              <button onClick={onRevoke} disabled={busy} className="text-xs text-red-600 hover:underline">Revoke</button>
            </>
          )}
          <button onClick={onAudit} className="text-xs text-[#3486cf] hover:underline">History</button>
        </div>
      </div>
      {open && !a.isOwner && (
        <div className="mt-3 border-t border-gray-100 pt-3">
          <OverrideEditor role={a.role} overrides={a.customPermissions || {}}
            onChange={(ov) => onOverrides(ov)} compact />
        </div>
      )}
    </div>
  );
}

// Per-capability override editor. Shows the role default and lets the owner
// explicitly grant/deny each non-reserved capability (reserved caps are never
// shown — they are Owner-only and can't be overridden).
function OverrideEditor({ role, overrides, onChange, compact }) {
  const defaults = new Set(defaultCapsForRole(role));
  function setOne(cap, value) {
    const next = { ...overrides };
    if (value === "default") delete next[cap];
    else next[cap] = value === "allow";
    onChange(next);
  }
  return (
    <div className={compact ? "" : "mt-4 border-t border-gray-100 pt-4"}>
      <p className="text-xs text-gray-500 mb-2">Custom permissions (overrides the role default)</p>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5">
        {OVERRIDABLE_CAPS.map((c) => {
          const def = defaults.has(c.key);
          const ov = overrides[c.key];
          const state = ov === true ? "allow" : ov === false ? "deny" : "default";
          return (
            <div key={c.key} className="flex items-center justify-between gap-2 text-xs">
              <span className="text-gray-700" title={c.key}>{c.label}</span>
              <select value={state} onChange={(e) => setOne(c.key, e.target.value)}
                className="border border-gray-300 rounded-sm px-1.5 py-0.5 bg-white">
                <option value="default">Default ({def ? "allow" : "deny"})</option>
                <option value="allow">Allow</option>
                <option value="deny">Deny</option>
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AuditDrawer({ who, data, onClose }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30" />
      <div className="relative w-full max-w-lg bg-white h-full overflow-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="p-5 border-b border-gray-100 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-gray-800">Audit history</p>
            <p className="text-xs text-gray-400">{who.email}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700">✕</button>
        </div>
        <div className="p-5">
          {!data ? (
            <div className="flex justify-center py-10">
              <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
            </div>
          ) : data.error ? (
            <p className="text-sm text-red-600">{data.error}</p>
          ) : (
            <>
              <Section title="Actions performed" rows={data.performed} />
              <Section title="Management actions received" rows={data.received} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, rows }) {
  return (
    <div className="mb-6">
      <p className="text-xs font-semibold text-gray-600 mb-2">{title} ({rows?.length || 0})</p>
      <div className="space-y-1.5">
        {(rows || []).map((r) => (
          <div key={r.id} className="text-xs border border-gray-100 rounded-sm p-2">
            <div className="flex justify-between">
              <span className="font-medium text-gray-700">{r.action}</span>
              <span className="text-gray-400">{r.at ? new Date(r.at).toLocaleString() : ""}</span>
            </div>
            {r.target && <p className="text-gray-400 mt-0.5 break-all">{JSON.stringify(r.target)}</p>}
          </div>
        ))}
        {(!rows || rows.length === 0) && <p className="text-xs text-gray-400">None.</p>}
      </div>
    </div>
  );
}
