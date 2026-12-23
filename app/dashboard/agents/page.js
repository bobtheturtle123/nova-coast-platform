"use client";

import { useEffect, useState, useMemo } from "react";
import { auth } from "@/lib/firebase";
import { isDemo, getDemoAgents } from "@/lib/demoData";
import Link from "next/link";
import { avatarColor, initials } from "@/lib/avatar";
import { useDashboardPermissions } from "@/lib/dashboardPermissions";
import { CUSTOMER_MERGE_ENABLED } from "@/lib/customerDedupe";

// Currency with cents + thousands separator ($7,506.5 -> $7,506.50)
const money = (n) =>
  `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Portal status chip — reflects each customer's portal identity (tenant-scoped).
// Values come from the API: contact_only / invited / registered / active / inactive / suspended.
const PORTAL_META = {
  active:       { label: "Active",      bg: "#DCFCE7", fg: "#15803D", bd: "#BBF7D0" },
  registered:   { label: "Registered",  bg: "#E0F2FE", fg: "#0369A1", bd: "#BAE6FD" },
  inactive:     { label: "Inactive",    bg: "#F1F5F9", fg: "#64748B", bd: "#E2E8F0" },
  invited:      { label: "Invited",     bg: "#FEF3C7", fg: "#B45309", bd: "#FDE68A" },
  suspended:    { label: "Suspended",   bg: "#FEE2E2", fg: "#B91C1C", bd: "#FECACA" },
  contact_only: { label: "Contact only",bg: "#F8FAFC", fg: "#94A3B8", bd: "#E2E8F0" },
};
function portalMeta(status) {
  return PORTAL_META[status] || PORTAL_META.contact_only;
}
function PortalChip({ status, size = "sm" }) {
  const m = portalMeta(status);
  const pad = size === "sm" ? "2px 8px" : "3px 10px";
  const fs  = size === "sm" ? 10.5 : 11.5;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      padding: pad, borderRadius: 99, fontSize: fs, fontWeight: 600,
      background: m.bg, color: m.fg, border: `1px solid ${m.bd}`, whiteSpace: "nowrap",
    }}>
      {m.label}
    </span>
  );
}

// Column template — computed inside component when canViewRevenue is known

// ─── Team group modal ──────────────────────────────────────────────────────────
function TeamGroupModal({ group, allAgents, onClose, onSaved }) {
  const isEdit = !!group;
  const [form, setForm] = useState({
    name:    group?.name    || "",
    members: group?.members || [],
    notes:   group?.notes   || "",
    partnerDiscount: {
      active:  group?.partnerDiscount?.active  || false,
      percent: group?.partnerDiscount?.percent || "",
      label:   group?.partnerDiscount?.label   || "Partner pricing",
    },
  });
  const [saving, setSaving] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");

  function toggleMember(id) {
    setForm((f) => ({
      ...f,
      members: f.members.includes(id) ? f.members.filter((x) => x !== id) : [...f.members, id],
    }));
  }

  const filteredAgents = useMemo(() => {
    if (!memberSearch.trim()) return allAgents;
    const q = memberSearch.toLowerCase();
    return allAgents.filter((a) =>
      a.name?.toLowerCase().includes(q) || a.email?.toLowerCase().includes(q)
    );
  }, [allAgents, memberSearch]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const url    = isEdit ? `/api/dashboard/customer-teams/${group.id}` : "/api/dashboard/customer-teams";
      const method = isEdit ? "PATCH" : "POST";
      const res  = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      onSaved(isEdit ? { ...group, ...form } : { ...form, id: data.id });
    } catch { /* ignore */ }
    setSaving(false);
  }

  return (
    <div className="modal-backdrop">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="modal-card relative w-full max-w-[480px] max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white flex items-center justify-between px-6 py-4" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <h2 className="text-[15px] font-semibold text-[#0F172A]">{isEdit ? "Edit Team" : "New Team"}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="label-field">Team Name</label>
            <input type="text" value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              className="input-field w-full" placeholder="e.g. RE/MAX Group, Coastal Agents" required />
          </div>
          <div>
            <label className="label-field">Notes</label>
            <input type="text" value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="input-field w-full" placeholder="Optional description" />
          </div>
          {/* Partner pricing — applies automatically to every member at checkout.
              Edit-only: the create endpoint doesn't persist it, so offering it on
              a new team would silently drop the rate. Save the team, then set it. */}
          {isEdit && (
          <div style={{ border: "1px solid var(--border-subtle)", borderRadius: 10, padding: 12 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input type="checkbox" checked={form.partnerDiscount.active}
                onChange={(e) => setForm((f) => ({ ...f, partnerDiscount: { ...f.partnerDiscount, active: e.target.checked } }))} />
              <span className="text-[13px] font-semibold text-[#0F172A]">Partner pricing</span>
            </label>
            <p className="text-xs text-gray-500 mt-1">
              Every member gets this discount automatically when they book — no promo code needed.
            </p>
            {form.partnerDiscount.active && (
              <div className="flex gap-2 mt-2.5">
                <div style={{ width: 110 }}>
                  <label className="label-field">% off</label>
                  <input type="number" min="1" max="100" step="0.5"
                    value={form.partnerDiscount.percent}
                    onChange={(e) => setForm((f) => ({ ...f, partnerDiscount: { ...f.partnerDiscount, percent: e.target.value } }))}
                    className="input-field w-full" placeholder="15" required />
                </div>
                <div className="flex-1">
                  <label className="label-field">Label shown to client</label>
                  <input type="text" value={form.partnerDiscount.label}
                    onChange={(e) => setForm((f) => ({ ...f, partnerDiscount: { ...f.partnerDiscount, label: e.target.value } }))}
                    className="input-field w-full" placeholder="e.g. Coldwell Banker partner rate" />
                </div>
              </div>
            )}
          </div>
          )}
          <div>
            <label className="label-field">Members ({form.members.length} selected)</label>
            <input type="text" value={memberSearch} onChange={(e) => setMemberSearch(e.target.value)}
              className="input-field w-full mb-2" placeholder="Search customers…" />
            <div style={{ border: "1px solid var(--border-subtle)", borderRadius: 10, maxHeight: 200, overflowY: "auto" }}>
              {filteredAgents.map((a) => {
                const on = form.members.includes(a.id);
                return (
                  <label key={a.id} style={{
                    display: "flex", alignItems: "center", gap: 10, padding: "9px 12px",
                    cursor: "pointer", background: on ? "var(--accent-50)" : "transparent",
                    borderBottom: "1px solid var(--border-subtle)",
                  }}>
                    <input type="checkbox" checked={on} onChange={() => toggleMember(a.id)}
                      style={{ width: 15, height: 15, accentColor: "var(--accent)" }} />
                    <div style={{
                      width: 28, height: 28, borderRadius: "50%", background: avatarColor(a.name || ""),
                      color: "#fff", fontSize: 10, fontWeight: 700, display: "flex",
                      alignItems: "center", justifyContent: "center", flexShrink: 0,
                    }}>
                      {initials(a.name || "?")}
                    </div>
                    <div className="min-w-0">
                      <p style={{ fontSize: 13, fontWeight: 500, color: "#0F172A" }} className="truncate">{a.name}</p>
                      <p style={{ fontSize: 11, color: "#9CA3AF" }} className="truncate">{a.email}</p>
                    </div>
                  </label>
                );
              })}
              {filteredAgents.length === 0 && (
                <p style={{ fontSize: 12, color: "#9CA3AF", padding: "12px 14px" }}>No customers found.</p>
              )}
            </div>
          </div>
          <div className="flex gap-3 pt-1">
            <button type="submit" disabled={saving || !form.name.trim()}
              className="btn-primary flex-1 py-2.5 text-sm">
              {saving ? "Saving…" : isEdit ? "Save Team" : "Create Team"}
            </button>
            <button type="button" onClick={onClose} className="btn-outline px-5 text-sm">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Customer modal ────────────────────────────────────────────────────────────
function CustomerModal({ agent, teams, onClose, onSaved, onDelete }) {
  const isEdit = !!agent;
  const [form, setForm] = useState({
    name:    agent?.name    || "",
    email:   agent?.email   || "",
    phone:   agent?.phone   || "",
    company: agent?.company || "",
    notes:   agent?.notes   || "",
    partnerDiscount: {
      active:  agent?.partnerDiscount?.active  || false,
      percent: agent?.partnerDiscount?.percent || "",
      label:   agent?.partnerDiscount?.label   || "Partner pricing",
    },
  });
  const [teamId,  setTeamId]  = useState("");
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");

  function set(f) { return (e) => setForm((p) => ({ ...p, [f]: e.target.value })); }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim()) { setError("Name and email are required."); return; }
    setSaving(true); setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res = isEdit
        ? await fetch(`/api/dashboard/agents/${agent.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(form),
          })
        : await fetch("/api/dashboard/agents", {
            method: "PUT",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(form),
          });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Failed to save."); setSaving(false); return; }

      const newCustomer = isEdit
        ? { ...agent, ...form }
        : { ...form, id: data.agentId, totalOrders: 0, totalSpent: 0 };

      if (!isEdit && teamId) {
        const team = teams.find((t) => t.id === teamId);
        const updatedMembers = [...(team?.members || []), newCustomer.id];
        await fetch(`/api/dashboard/customer-teams/${teamId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ members: updatedMembers }),
        });
      }

      onSaved(newCustomer, teamId || null);
    } catch { setError("Something went wrong."); setSaving(false); }
  }

  return (
    <div className="modal-backdrop">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="modal-card relative w-full max-w-[480px] max-h-[90dvh] overflow-y-auto">
        <div className="sticky top-0 bg-white z-10 flex items-center justify-between px-6 py-4" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <h2 className="text-[15px] font-semibold text-[#0F172A]">{isEdit ? "Edit Customer" : "New Customer"}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {isEdit && (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
              background: "var(--bg-subtle)", border: "1px solid var(--border-subtle)",
              borderRadius: 10, padding: "9px 12px",
            }}>
              <div>
                <p style={{ fontSize: 10.5, fontWeight: 700, color: "#6B7280", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                  Portal access
                </p>
                {agent?.lastLoginAt
                  ? <p style={{ fontSize: 11.5, color: "#9CA3AF", marginTop: 2 }}>Last login {new Date(agent.lastLoginAt).toLocaleDateString()}</p>
                  : <p style={{ fontSize: 11.5, color: "#9CA3AF", marginTop: 2 }}>No portal sign-in recorded</p>}
              </div>
              <PortalChip status={agent?.portalStatus} size="md" />
            </div>
          )}
          <div>
            <label className="label-field">Full Name</label>
            <input type="text" value={form.name} onChange={set("name")}
              className="input-field w-full" placeholder="Jane Smith" required />
          </div>
          <div>
            <label className="label-field">Email</label>
            <input type="email" value={form.email} onChange={set("email")}
              className="input-field w-full" placeholder="jane@example.com" required disabled={isEdit} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-field">Phone</label>
              <input type="tel" value={form.phone} onChange={set("phone")}
                className="input-field w-full" placeholder="(619) 555-0100" />
            </div>
            <div>
              <label className="label-field">Company / Brokerage</label>
              <input type="text" value={form.company} onChange={set("company")}
                className="input-field w-full" placeholder="Keller Williams" />
            </div>
          </div>
          <div>
            <label className="label-field">Group</label>
            {teams.length === 0 ? (
              <p className="text-xs text-gray-400 mt-0.5">No groups yet — create one with "+ New team".</p>
            ) : (
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}
                className="input-field w-full">
                <option value="">— No group —</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            )}
          </div>
          {/* Partner pricing for this one customer. Edit-only: the create
              endpoint doesn't persist it, so it would be dropped on a new
              customer. A team-wide rate lives on the group instead. */}
          {isEdit && (
            <div style={{ border: "1px solid var(--border-subtle)", borderRadius: 10, padding: 12 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={form.partnerDiscount.active}
                  onChange={(e) => setForm((f) => ({ ...f, partnerDiscount: { ...f.partnerDiscount, active: e.target.checked } }))} />
                <span className="text-[13px] font-semibold text-[#0F172A]">Partner pricing</span>
              </label>
              <p className="text-xs text-gray-500 mt-1">
                Applies automatically whenever this customer books — no promo code needed.
              </p>
              {form.partnerDiscount.active && (
                <div className="flex gap-2 mt-2.5">
                  <div style={{ width: 110 }}>
                    <label className="label-field">% off</label>
                    <input type="number" min="1" max="100" step="0.5"
                      value={form.partnerDiscount.percent}
                      onChange={(e) => setForm((f) => ({ ...f, partnerDiscount: { ...f.partnerDiscount, percent: e.target.value } }))}
                      className="input-field w-full" placeholder="15" required />
                  </div>
                  <div className="flex-1">
                    <label className="label-field">Label shown to client</label>
                    <input type="text" value={form.partnerDiscount.label}
                      onChange={(e) => setForm((f) => ({ ...f, partnerDiscount: { ...f.partnerDiscount, label: e.target.value } }))}
                      className="input-field w-full" placeholder="e.g. Coldwell Banker partner rate" />
                  </div>
                </div>
              )}
            </div>
          )}
          <div>
            <label className="label-field">Internal Notes</label>
            <textarea value={form.notes} onChange={set("notes")} rows={3}
              className="input-field w-full resize-none" placeholder="Internal notes about this customer…" />
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-3 pt-1">
            <button type="submit" disabled={saving}
              className="btn-primary flex-1 py-2.5 text-sm">
              {saving ? "Saving…" : isEdit ? "Save Changes" : "Create Customer"}
            </button>
            <button type="button" onClick={onClose} className="btn-outline px-5 text-sm">Cancel</button>
          </div>
          {isEdit && onDelete && (
            <button type="button"
              onClick={() => { onDelete(agent); onClose(); }}
              className="w-full text-sm font-medium text-red-600 hover:bg-red-50 rounded-lg py-2 transition-colors">
              Delete customer
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

// ─── CSV Import Modal ─────────────────────────────────────────────────────────
const MAX_IMPORT_ROWS = 500;

function parseAryeoCSV(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  // Detect separator: tabs or commas
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const headers = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ""));
  return lines.slice(1).map((line) => {
    const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
    const obj  = {};
    headers.forEach((h, i) => { obj[h] = cols[i] || ""; });
    // Map common column names across Aryeo, HD Photo Hub, and generic exports.
    const fullName = obj["name"] || obj["fullname"] || obj["clientname"] || obj["contactname"] || "";
    const [fnFromFull, ...lnRest] = fullName.split(" ");
    return {
      firstName: obj["firstname"] || obj["first"] || obj["clientfirstname"] || obj["contactfirstname"] || fnFromFull || "",
      lastName:  obj["lastname"]  || obj["last"]  || obj["clientlastname"]  || obj["contactlastname"]  || lnRest.join(" ") || "",
      email:     obj["email"] || obj["emailaddress"] || obj["clientemail"] || obj["contactemail"] || "",
      phone:     obj["phone"] || obj["phonenumber"] || obj["mobile"] || obj["mobilephone"] || obj["cell"] || obj["clientphone"] || "",
      company:   obj["officebrokerage"] || obj["officebrokerageteamname"] || obj["brokerage"] || obj["office"] || obj["company"] || obj["agency"] || "",
      notes:     obj["licensenumber"] ? `License: ${obj["licensenumber"]}` : (obj["notes"] || ""),
    };
  }).filter((r) => r.email.trim());
}

function ImportModal({ onClose, onImported }) {
  const [rows,       setRows]       = useState([]);
  const [fileName,   setFileName]   = useState("");
  const [importing,  setImporting]  = useState(false);
  const [done,       setDone]       = useState(null); // { imported, skipped }
  const [error,      setError]      = useState("");

  function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const parsed = parseAryeoCSV(ev.target.result || "");
      setRows(parsed.slice(0, MAX_IMPORT_ROWS));
      if (parsed.length > MAX_IMPORT_ROWS) {
        setError(`CSV has ${parsed.length} contacts — only the first ${MAX_IMPORT_ROWS} will be imported.`);
      } else {
        setError("");
      }
    };
    reader.readAsText(file);
  }

  async function handleImport() {
    if (!rows.length) return;
    setImporting(true); setError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res   = await fetch("/api/dashboard/agents/import", {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ contacts: rows }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Import failed."); setImporting(false); return; }
      setDone({ imported: data.imported, skipped: data.skipped });
      onImported(data.imported);
    } catch {
      setError("Something went wrong. Please try again.");
    }
    setImporting(false);
  }

  return (
    <div className="modal-backdrop">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="modal-card relative w-full max-w-[560px] max-h-[90dvh] overflow-y-auto">
        <div className="sticky top-0 bg-white z-10 flex items-center justify-between px-6 py-4" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <div>
            <h2 className="text-[15px] font-semibold text-[#0F172A]">Import Customer Data</h2>
            <p className="text-xs text-gray-400 mt-0.5">Upload a CSV exported from Aryeo, HD Photo Hub, or any tool — or use the template below.</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>

        <div className="p-6 space-y-4">
          {/* File picker */}
          {!done && (
            <>
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">CSV Template</p>
                <button
                  onClick={() => {
                    const header = "First Name\tLast Name\tEmail\tPhone\tOffice/Brokerage/Team Name\tLicense Number\tTimezone";
                    const example = "Jane\tSmith\tjane@example.com\t5551234567\tExample Realty\t\tUS/Pacific";
                    const blob = new Blob([header + "\n" + example], { type: "text/tab-separated-values" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = "customers-template.csv";
                    a.click();
                  }}
                  className="flex items-center gap-1.5 text-xs text-[#3486cf] border border-[#3486cf]/20 px-3 py-1.5 rounded-lg hover:bg-[#3486cf]/5 font-medium transition-colors"
                >
                  <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                  </svg>
                  Download Template
                </button>
              </div>
              <label className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-xl p-8 cursor-pointer transition-colors ${rows.length ? "border-[#3486cf]/40 bg-blue-50/40" : "border-gray-200 hover:border-[#3486cf]/30"}`}>
                <svg width="24" height="24" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-gray-400">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                </svg>
                {fileName ? (
                  <p className="text-sm font-medium text-[#3486cf]">{fileName} — {rows.length} contacts</p>
                ) : (
                  <p className="text-sm text-gray-500">Click to select CSV file</p>
                )}
                <input type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={handleFile} />
              </label>

              {error && <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{error}</p>}

              {rows.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-gray-500 mb-2 uppercase tracking-wide">Preview (first 3)</p>
                  <div className="border border-gray-100 rounded-xl overflow-x-auto text-xs">
                    <table className="w-full min-w-[420px]">
                      <thead className="bg-gray-50">
                        <tr>
                          {["Name", "Email", "Phone", "Company"].map((h) => (
                            <th key={h} className="text-left px-3 py-2 font-semibold text-gray-500">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.slice(0, 3).map((r, i) => (
                          <tr key={i} className="border-t border-gray-50">
                            <td className="px-3 py-2 text-gray-700">{[r.firstName, r.lastName].filter(Boolean).join(" ") || "—"}</td>
                            <td className="px-3 py-2 text-gray-500 truncate max-w-[160px]">{r.email}</td>
                            <td className="px-3 py-2 text-gray-500">{r.phone || "—"}</td>
                            <td className="px-3 py-2 text-gray-500 truncate max-w-[120px]">{r.company || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {rows.length > 3 && (
                      <p className="px-3 py-2 text-gray-400 border-t border-gray-50">…and {rows.length - 3} more</p>
                    )}
                  </div>
                </div>
              )}

              <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
                <p className="text-xs text-[#3486cf] font-medium">
                  An email will be sent to you when the import completes. Duplicate emails are automatically skipped. Maximum {MAX_IMPORT_ROWS} contacts per import.
                </p>
              </div>
            </>
          )}

          {/* Done state */}
          {done && (
            <div className="text-center py-6">
              <div className="w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-3">
                <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="#059669" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7"/>
                </svg>
              </div>
              <p className="font-semibold text-gray-900 mb-1">Import complete</p>
              <p className="text-sm text-gray-500">
                {done.imported} contact{done.imported !== 1 ? "s" : ""} imported
                {done.skipped > 0 ? ` · ${done.skipped} skipped (duplicates)` : ""}
              </p>
              <p className="text-xs text-gray-400 mt-2">A confirmation email has been sent to you.</p>
            </div>
          )}
        </div>

        {!done && (
          <div className="px-6 py-4 flex justify-end gap-3" style={{ borderTop: "1px solid var(--border-subtle)" }}>
            <button onClick={onClose} className="btn-outline px-5 text-sm">Cancel</button>
            <button
              onClick={handleImport}
              disabled={!rows.length || importing}
              className="btn-primary text-sm px-6">
              {importing ? `Importing ${rows.length} contacts…` : `Import ${rows.length} contact${rows.length !== 1 ? "s" : ""}`}
            </button>
          </div>
        )}
        {done && (
          <div className="px-6 py-4 flex justify-end" style={{ borderTop: "1px solid var(--border-subtle)" }}>
            <button onClick={onClose} className="btn-primary text-sm px-6">Done</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Duplicate review & merge modal ────────────────────────────────────────────
// Lists potential-duplicate clusters within the tenant. The admin picks ONE
// survivor per cluster, previews the merge (dryRun), then executes it. All
// merging happens server-side within the caller's own tenant; bookings,
// galleries and invoices (keyed by email) are never touched.
const CONF_META = {
  high:   { label: "Likely duplicate",   bg: "#FEE2E2", fg: "#B91C1C", bd: "#FECACA" },
  medium: { label: "Possible duplicate", bg: "#FEF3C7", fg: "#B45309", bd: "#FDE68A" },
  low:    { label: "Weak match",         bg: "#F1F5F9", fg: "#64748B", bd: "#E2E8F0" },
};
const MATCH_LABEL = { email: "same email", phone: "same phone", name: "same name" };

function DuplicatesModal({ clusters, onClose, onMerged }) {
  // Per-cluster UI state keyed by cluster index.
  const [primary, setPrimary] = useState({});   // idx -> chosen survivor id
  const [preview, setPreview] = useState({});    // idx -> preview object
  const [busy, setBusy]       = useState({});    // idx -> "preview" | "merge"
  const [error, setError]     = useState({});    // idx -> message
  const [done, setDone]       = useState({});    // idx -> result summary

  async function callMerge(idx, cluster, dryRun) {
    const primaryId = primary[idx] || cluster.members[0]?.id;
    const duplicateIds = cluster.members.map((m) => m.id).filter((id) => id !== primaryId);
    if (!primaryId || duplicateIds.length === 0) return;
    setError((e) => ({ ...e, [idx]: null }));
    setBusy((b) => ({ ...b, [idx]: dryRun ? "preview" : "merge" }));
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/dashboard/agents/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ primaryId, duplicateIds, dryRun }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError((e) => ({ ...e, [idx]: d.error || "Request failed." })); return; }
      if (dryRun) { setPreview((p) => ({ ...p, [idx]: d.preview })); }
      else {
        setDone((x) => ({ ...x, [idx]: d }));
        setPreview((p) => ({ ...p, [idx]: null }));
      }
    } catch {
      setError((e) => ({ ...e, [idx]: "Network error." }));
    } finally {
      setBusy((b) => ({ ...b, [idx]: null }));
    }
  }

  const anyDone = Object.keys(done).length > 0;

  return (
    <div className="modal-backdrop">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="modal-card relative w-full max-w-[640px] max-h-[90dvh] overflow-y-auto">
        <div className="sticky top-0 bg-white flex items-center justify-between px-6 py-4 z-10" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <div>
            <h2 className="text-[15px] font-semibold text-[#0F172A]">Review potential duplicates</h2>
            <p className="text-xs text-gray-400 mt-0.5">{clusters.length} group{clusters.length === 1 ? "" : "s"} flagged by email, phone or name</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>

        <div className="p-6 space-y-5">
          {CUSTOMER_MERGE_ENABLED ? (
            <div className="text-xs text-gray-500 rounded-lg px-3 py-2.5" style={{ background: "#F8FAFC", border: "1px solid #E2E8F0" }}>
              Pick the record to keep, preview the merge, then confirm. Bookings, galleries and invoices stay linked by email and are never changed. A registered portal account with a different email can’t be merged away.
            </div>
          ) : (
            <div className="text-xs rounded-lg px-3 py-2.5" style={{ background: "#FFFBEB", border: "1px solid #FDE68A", color: "#92400E" }}>
              <span className="font-semibold">Detection only.</span> Merging is turned off while we verify that every historical relationship — galleries, bookings, invoices, payment history, download links and portal permissions — is preserved and fully restorable. Nothing here changes, archives or deletes any customer record. You can preview what a merge <em>would</em> do, but it will not run.
            </div>
          )}

          {clusters.map((cluster, idx) => {
            const chosen = primary[idx] || cluster.members[0]?.id;
            const cm = CONF_META[cluster.confidence] || CONF_META.low;
            const pv = preview[idx];
            const result = done[idx];

            return (
              <div key={idx} style={{ border: "1px solid var(--border-subtle)", borderRadius: 12, overflow: "hidden" }}>
                <div className="flex items-center gap-2 px-4 py-2.5" style={{ background: "#FAFBFC", borderBottom: "1px solid var(--border-subtle)" }}>
                  <span style={{
                    fontSize: 10.5, fontWeight: 700, borderRadius: 99, padding: "2px 9px",
                    background: cm.bg, color: cm.fg, border: `1px solid ${cm.bd}`,
                  }}>{cm.label}</span>
                  {(cluster.matchedBy || []).map((m) => (
                    <span key={m} className="text-[11px] text-gray-500">{MATCH_LABEL[m] || m}</span>
                  ))}
                  <span className="text-[11px] text-gray-400 ml-auto">{cluster.members.length} records</span>
                </div>

                {result ? (
                  <div className="px-4 py-4 text-sm" style={{ color: "#15803D" }}>
                    ✓ Merged {result.merged} record{result.merged === 1 ? "" : "s"} into the survivor.
                    {result.secondaryEmails?.length ? ` Kept ${result.secondaryEmails.length} secondary email${result.secondaryEmails.length === 1 ? "" : "s"}.` : ""}
                    {result.blocked?.length ? (
                      <div className="text-[12px] mt-1" style={{ color: "#B45309" }}>
                        {result.blocked.length} record{result.blocked.length === 1 ? " was" : "s were"} kept separate (registered account with a different email).
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <div className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                      {cluster.members.map((mem) => (
                        <label key={mem.id} className="flex items-start gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50">
                          <input
                            type="radio"
                            name={`primary-${idx}`}
                            checked={chosen === mem.id}
                            onChange={() => { setPrimary((p) => ({ ...p, [idx]: mem.id })); setPreview((p) => ({ ...p, [idx]: null })); }}
                            className="mt-1"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-[#0F172A] truncate">{mem.name || "(no name)"}</span>
                              {mem.hasAccount && <span style={{ fontSize: 9.5, fontWeight: 700, color: "#0369A1", background: "#E0F2FE", border: "1px solid #BAE6FD", borderRadius: 99, padding: "1px 6px" }}>Registered</span>}
                              {mem.emailHadMailto && <span style={{ fontSize: 9.5, fontWeight: 700, color: "#B91C1C", background: "#FEE2E2", border: "1px solid #FECACA", borderRadius: 99, padding: "1px 6px" }}>malformed email</span>}
                              {chosen === mem.id && <span style={{ fontSize: 9.5, fontWeight: 700, color: "#15803D", background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: 99, padding: "1px 6px" }}>keep</span>}
                            </div>
                            <div className="text-[12px] text-gray-500 mt-0.5 break-all">
                              {mem.email || "(no email)"}{mem.phone ? ` · ${mem.phone}` : ""}{mem.company ? ` · ${mem.company}` : ""}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>

                    {pv && (
                      <div className="px-4 py-3 text-[12px]" style={{ background: "#F8FAFC", borderTop: "1px solid var(--border-subtle)" }}>
                        <div className="font-semibold text-[#0F172A] mb-1">Merge preview</div>
                        <div className="text-gray-600">Survivor email: <span className="font-medium">{pv.survivor?.email || "—"}</span></div>
                        {pv.secondaryEmails?.length ? <div className="text-gray-600">Secondary emails kept: {pv.secondaryEmails.join(", ")}</div> : null}
                        <div className="text-gray-600">Records to delete: {pv.willDeleteIds?.length || 0}</div>
                        {pv.teamUpdates?.length ? <div className="text-gray-600">Teams updated: {pv.teamUpdates.length}</div> : null}
                        {pv.blocked?.length ? <div style={{ color: "#B45309" }} className="mt-1">{pv.blocked.length} kept separate (registered account, different email).</div> : null}
                      </div>
                    )}

                    {error[idx] && <div className="px-4 py-2 text-[12px]" style={{ color: "#B91C1C" }}>{error[idx]}</div>}

                    <div className="flex items-center justify-end gap-2 px-4 py-3" style={{ borderTop: "1px solid var(--border-subtle)" }}>
                      {!pv ? (
                        <button onClick={() => callMerge(idx, cluster, true)} disabled={busy[idx] === "preview"} className="btn-outline text-sm px-4 py-1.5">
                          {busy[idx] === "preview" ? "Checking…" : "Preview merge"}
                        </button>
                      ) : (
                        <>
                          <button onClick={() => setPreview((p) => ({ ...p, [idx]: null }))} className="btn-outline text-sm px-4 py-1.5">Back</button>
                          {CUSTOMER_MERGE_ENABLED ? (
                            <button onClick={() => callMerge(idx, cluster, false)} disabled={busy[idx] === "merge" || !(pv.willDeleteIds?.length)} className="btn-primary text-sm px-4 py-1.5">
                              {busy[idx] === "merge" ? "Merging…" : "Confirm merge"}
                            </button>
                          ) : (
                            <span className="text-[11px]" style={{ color: "#92400E" }}>Merging disabled — preview only</span>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}

          {clusters.length === 0 && (
            <div className="text-center text-sm text-gray-400 py-8">No potential duplicates found.</div>
          )}
        </div>

        <div className="sticky bottom-0 bg-white px-6 py-4 flex justify-end" style={{ borderTop: "1px solid var(--border-subtle)" }}>
          <button onClick={anyDone ? onMerged : onClose} className="btn-primary text-sm px-6">{anyDone ? "Done" : "Close"}</button>
        </div>
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function AgentsPage() {
  const [agents,        setAgents]        = useState([]);
  const [teams,         setTeams]         = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [search,        setSearch]        = useState("");
  const [selectedGroup, setSelectedGroup] = useState(null); // null=all, "uncategorized", or team.id
  const [sortBy,        setSortBy]        = useState("orders");
  const [showModal,     setShowModal]     = useState(false);
  const [editing,       setEditing]       = useState(null);
  const [showTeamModal, setShowTeamModal] = useState(false);
  const [editingTeam,   setEditingTeam]   = useState(null);
  const [showImport,    setShowImport]    = useState(false);
  const [duplicates,    setDuplicates]    = useState([]);
  const [showDuplicates, setShowDuplicates] = useState(false);

  const { permissions, userRole } = useDashboardPermissions();
  const isOwnerOrAdmin = userRole === "owner" || userRole === "admin" || userRole === null;
  const canViewRevenue = isOwnerOrAdmin || !!permissions?.canViewRevenue;
  const COLS = canViewRevenue ? "1.5fr 1fr 0.9fr 0.6fr 0.7fr 0.95fr 60px" : "1.5fr 1fr 0.9fr 0.8fr 0.95fr 60px";

  useEffect(() => { loadAll(); }, []);

  async function loadDuplicates() {
    if (isDemo()) { setDuplicates([]); return; }
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/dashboard/agents/duplicates", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { const d = await res.json(); setDuplicates(d.clusters || []); }
    } catch { /* non-fatal */ }
  }

  async function loadAll() {
    if (isDemo()) {
      const d = getDemoAgents();
      setAgents(d.agents);
      setTeams(d.teams);
      setLoading(false);
      return;
    }
    const token = await auth.currentUser?.getIdToken(true);
    const [agentsRes, teamsRes] = await Promise.all([
      fetch("/api/dashboard/agents",         { headers: { Authorization: `Bearer ${token}` } }),
      fetch("/api/dashboard/customer-teams", { headers: { Authorization: `Bearer ${token}` } }),
    ]);
    if (agentsRes.ok) { const d = await agentsRes.json(); setAgents(d.agents || []); }
    if (teamsRes.ok)  { const d = await teamsRes.json();  setTeams(d.teams  || []); }
    setLoading(false);
    loadDuplicates();
  }

  const totalRevenue = useMemo(() => agents.reduce((s, a) => s + (a.totalSpent || 0), 0), [agents]);

  const topAgent = useMemo(() =>
    agents.reduce((best, a) =>
      (!best || (a.totalOrders || 0) > (best.totalOrders || 0)) ? a : best
    , null)
  , [agents]);

  const addedThisMonth = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear(); const m = now.getMonth();
    return agents.filter((a) => {
      if (!a.firstOrderAt) return false;
      const d = new Date(a.firstOrderAt);
      return d.getFullYear() === y && d.getMonth() === m;
    }).length;
  }, [agents]);

  const allMemberIds = useMemo(() => new Set(teams.flatMap((t) => t.members || [])), [teams]);

  const uncategorizedCount = useMemo(
    () => agents.filter((a) => !allMemberIds.has(a.id)).length,
    [agents, allMemberIds]
  );

  function agentGroupName(agentId) {
    return teams.find((t) => (t.members || []).includes(agentId))?.name || null;
  }

  const filtered = useMemo(() => {
    let list = agents;

    if (selectedGroup === "uncategorized") {
      list = list.filter((a) => !allMemberIds.has(a.id));
    } else if (selectedGroup) {
      const team = teams.find((t) => t.id === selectedGroup);
      const members = new Set(team?.members || []);
      list = list.filter((a) => members.has(a.id));
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((a) =>
        a.name?.toLowerCase().includes(q) ||
        a.email?.toLowerCase().includes(q) ||
        a.company?.toLowerCase().includes(q)
      );
    }

    const sorted = [...list];
    if (sortBy === "orders")  sorted.sort((a, b) => (b.totalOrders || 0) - (a.totalOrders || 0));
    if (sortBy === "revenue") sorted.sort((a, b) => (b.totalSpent  || 0) - (a.totalSpent  || 0));
    if (sortBy === "az")      sorted.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    if (sortBy === "recent")  sorted.sort((a, b) => new Date(b.firstOrderAt || 0) - new Date(a.firstOrderAt || 0));
    if (sortBy === "active")  sorted.sort((a, b) => new Date(b.lastOrderAt  || 0) - new Date(a.lastOrderAt  || 0));
    return sorted;
  }, [agents, teams, selectedGroup, search, sortBy, allMemberIds]);

  function handleSaved(updated, addedToTeamId) {
    if (editing) {
      setAgents((prev) => prev.map((a) => a.id === updated.id ? updated : a));
    } else {
      setAgents((prev) => [updated, ...prev]);
    }
    if (addedToTeamId) {
      setTeams((prev) => prev.map((t) =>
        t.id === addedToTeamId ? { ...t, members: [...(t.members || []), updated.id] } : t
      ));
    }
    setShowModal(false);
    setEditing(null);
  }

  async function deleteAgent(agent) {
    if (!confirm(`Remove ${agent.name} from your customer list? This does not affect existing bookings.`)) return;
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/agents/${agent.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setAgents((prev) => prev.filter((a) => a.id !== agent.id));
  }

  async function saveTeam(form) {
    const token = await auth.currentUser.getIdToken();
    if (editingTeam) {
      await fetch(`/api/dashboard/customer-teams/${editingTeam.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(form),
      });
      setTeams((prev) => prev.map((t) => t.id === editingTeam.id ? { ...t, ...form } : t));
    } else {
      const res  = await fetch("/api/dashboard/customer-teams", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      setTeams((prev) => [...prev, { ...form, id: data.id }]);
    }
    setShowTeamModal(false);
    setEditingTeam(null);
  }

  async function deleteTeam(team) {
    if (!confirm(`Delete team "${team.name}"?`)) return;
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/customer-teams/${team.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setTeams((prev) => prev.filter((t) => t.id !== team.id));
  }

  function exportCustomersCSV() {
    const headers = ["Name","Email","Phone","Company","Total Orders","Total Spent","First Order","Last Order","Portal Status","Last Login"];
    const rows = agents.map((a) => [
      a.name || "", a.email || "", a.phone || "", a.company || "",
      a.totalOrders ?? 0, a.totalSpent ?? 0,
      a.firstOrderAt ? new Date(a.firstOrderAt).toLocaleDateString() : "",
      a.lastOrderAt  ? new Date(a.lastOrderAt).toLocaleDateString()  : "",
      portalMeta(a.portalStatus).label,
      a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleDateString() : "",
    ]);
    const csv  = [headers, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = `customers-${new Date().toISOString().slice(0,10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );

  const topPct = topAgent && totalRevenue > 0
    ? Math.round(((topAgent.totalSpent || 0) / totalRevenue) * 100) : 0;

  const sortedTeams = [...teams].sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const selectedGroupLabel = selectedGroup === null
    ? "Group: All"
    : selectedGroup === "uncategorized"
      ? "Group: Uncategorized"
      : `Group: ${teams.find((t) => t.id === selectedGroup)?.name || ""}`;

  return (
    <div className="px-4 sm:px-7 pt-6 pb-10" style={{ maxWidth: 1280, margin: "0 auto" }}>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h1 className="page-title">Customers</h1>
          <p className="page-subtitle">
            {agents.length} customer{agents.length !== 1 ? "s" : ""}
            {canViewRevenue && ` · ${money(totalRevenue)} total revenue`}
            {addedThisMonth > 0 && ` · ${addedThisMonth} added this month`}
          </p>
        </div>

        {/* Desktop: full action row */}
        <div className="hidden sm:flex items-center gap-2 flex-shrink-0">
          {isOwnerOrAdmin && duplicates.length > 0 && (
            <button onClick={() => setShowDuplicates(true)}
              className="btn-outline text-sm px-3.5 py-2 flex items-center gap-1.5"
              style={{ borderColor: "#FDE68A", color: "#B45309", background: "#FFFBEB" }}>
              Review duplicates
              <span style={{ background: "#F59E0B", color: "#fff", fontSize: 10.5, fontWeight: 700, borderRadius: 99, padding: "1px 7px" }}>
                {duplicates.length}
              </span>
            </button>
          )}
          {agents.length > 0 && (
            <button onClick={exportCustomersCSV} className="btn-outline text-sm px-3.5 py-2">Export CSV</button>
          )}
          <button onClick={() => setShowImport(true)} className="btn-outline text-sm px-3.5 py-2">Import Customers</button>
          <button onClick={() => { setEditingTeam(null); setShowTeamModal(true); }} className="btn-outline text-sm px-3.5 py-2">+ New team</button>
          <button onClick={() => { setEditing(null); setShowModal(true); }} className="btn-primary text-sm px-3.5 py-2">+ New customer</button>
        </div>

        {/* Mobile: primary action + overflow menu */}
        <div className="flex sm:hidden items-center gap-2">
          <button onClick={() => { setEditing(null); setShowModal(true); }}
            className="btn-primary flex-1 justify-center" style={{ minHeight: 44, fontSize: 14 }}>
            + New customer
          </button>
          <details className="relative">
            <summary className="btn-outline list-none cursor-pointer select-none flex items-center justify-center [&::-webkit-details-marker]:hidden"
              style={{ minHeight: 44, minWidth: 44, padding: "0 12px", fontSize: 18 }} aria-label="More actions">⋯</summary>
            <div className="absolute right-0 mt-1 z-30 bg-white border border-gray-200 rounded-xl shadow-lg py-1 w-52 overflow-hidden">
              {isOwnerOrAdmin && duplicates.length > 0 && (
                <button onClick={() => setShowDuplicates(true)} className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 flex items-center justify-between" style={{ color: "#B45309" }}>
                  Review duplicates
                  <span style={{ background: "#F59E0B", color: "#fff", fontSize: 10.5, fontWeight: 700, borderRadius: 99, padding: "1px 7px" }}>{duplicates.length}</span>
                </button>
              )}
              {agents.length > 0 && (
                <button onClick={exportCustomersCSV} className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50">Export CSV</button>
              )}
              <button onClick={() => setShowImport(true)} className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50">Import Customers</button>
              <button onClick={() => { setEditingTeam(null); setShowTeamModal(true); }} className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50">+ New team</button>
            </div>
          </details>
        </div>
      </div>

      {/* ── Stat cards ─────────────────────────────────────────────────────── */}
      {agents.length === 0 ? (
        <div className="card p-16 text-center mb-5">
          <div className="w-12 h-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
            <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-gray-400">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
          <p className="font-semibold text-[#0F172A] mb-1">No customers yet</p>
          <p className="text-sm text-gray-400 mb-4">Customers are added automatically when someone books, or add them manually.</p>
          <button onClick={() => setShowModal(true)} className="btn-primary text-sm px-5 py-2">+ Add First Customer</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:[grid-template-columns:1.1fr_1.1fr_1.6fr]" style={{ gap: 14, marginBottom: 20 }}>

          {/* Navy — Total Customers */}
          <div style={{
            background: "linear-gradient(135deg, #0F172A, #1E293B)",
            border: "1px solid #0F172A", borderRadius: 16, padding: "18px 20px",
            display: "flex", flexDirection: "column", gap: 4,
          }}>
            <p style={{ fontSize: 10.5, fontWeight: 700, color: "rgba(255,255,255,0.7)", letterSpacing: "0.08em", textTransform: "uppercase" }}>
              Total Customers
            </p>
            <p style={{ fontSize: 32, fontWeight: 700, color: "#fff", letterSpacing: -0.7, lineHeight: 1.05, marginTop: 4 }}>
              {agents.length}
            </p>
            <p style={{ fontSize: 12, color: "rgba(255,255,255,0.65)" }}>
              {addedThisMonth > 0 ? `+${addedThisMonth} added this month` : "All time"}
            </p>
          </div>

          {/* Gold — Total Revenue */}
          <div style={{
            background: "linear-gradient(135deg, #FEFBF4, #fff)",
            border: "1px solid #FDF3DC", borderRadius: 16, padding: "18px 20px",
            display: "flex", flexDirection: "column", gap: 4,
          }}>
            <p style={{ fontSize: 10.5, fontWeight: 700, color: "#A8843F", letterSpacing: "0.08em", textTransform: "uppercase" }}>
              Lifetime Revenue
            </p>
            <p style={{ fontSize: 32, fontWeight: 700, color: "#A8843F", letterSpacing: -0.7, lineHeight: 1.05, marginTop: 4 }}>
              {canViewRevenue ? money(totalRevenue) : "—"}
            </p>
            <p style={{ fontSize: 12, color: "#A8843F", opacity: 0.7 }}>lifetime · all customers</p>
          </div>

          {/* Top Customer */}
          {topAgent ? (
            <button
              onClick={() => { setEditing(topAgent); setShowModal(true); }}
              className="hidden md:block"
              style={{
                position: "relative", overflow: "hidden",
                background: "#fff", border: "1px solid #E9ECF0", borderRadius: 16,
                padding: "18px 100px 18px 20px", textAlign: "left",
                cursor: "pointer", transition: "box-shadow .15s", width: "100%",
              }}
              onMouseEnter={(e) => e.currentTarget.style.boxShadow = "0 4px 16px rgba(0,0,0,0.08)"}
              onMouseLeave={(e) => e.currentTarget.style.boxShadow = "none"}
            >
              <div style={{
                position: "absolute", right: 10, top: 10,
                fontSize: 9.5, fontWeight: 700, color: "#A8843F",
                background: "#FEFBF4", padding: "2px 8px", borderRadius: 99,
                border: "1px solid #FDF3DC", letterSpacing: "0.06em", textTransform: "uppercase",
              }}>★ Top customer</div>
              <p style={{ fontSize: 10.5, fontWeight: 700, color: "#6B7280", letterSpacing: "0.08em", textTransform: "uppercase" }}>Top Customer</p>
              <p style={{ fontSize: 22, fontWeight: 700, color: "#0F172A", letterSpacing: -0.3, lineHeight: 1.1, marginTop: 4 }}>
                {topAgent.name}
              </p>
              <p style={{ fontSize: 12, color: "#6B7280", marginTop: 2 }}>
                {canViewRevenue
                  ? `Highest lifetime spend · ${money(topAgent.totalSpent || 0)}`
                  : `Most orders · ${topAgent.totalOrders} order${topAgent.totalOrders !== 1 ? "s" : ""}`}
                {canViewRevenue && topPct > 0 && ` · ${topPct}% of revenue`}
              </p>
              <div style={{
                position: "absolute", right: 18, top: "50%", transform: "translateY(-50%)",
                width: 64, height: 64, borderRadius: "50%",
                background: avatarColor(topAgent.name || ""),
                color: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 22, fontWeight: 700,
              }}>
                {initials(topAgent.name || "")}
              </div>
            </button>
          ) : (
            <div className="hidden md:block" style={{ background: "#fff", border: "1px solid #E9ECF0", borderRadius: 16, padding: "18px 20px" }}>
              <p style={{ fontSize: 10.5, fontWeight: 700, color: "#6B7280", letterSpacing: "0.08em", textTransform: "uppercase" }}>Top Customer</p>
              <p style={{ fontSize: 13, color: "#9CA3AF", marginTop: 8 }}>No data yet</p>
            </div>
          )}
        </div>
      )}

      {/* Customer Insights — mobile-only collapsible (Top Customer lives here on small screens) */}
      {agents.length > 0 && topAgent && (
        <details className="md:hidden [&::-webkit-details-marker]:hidden group" style={{ marginTop: -8, marginBottom: 20 }}>
          <summary
            className="list-none [&::-webkit-details-marker]:hidden"
            style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              background: "#fff", border: "1px solid #E9ECF0", borderRadius: 14,
              padding: "12px 16px", minHeight: 44, cursor: "pointer",
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Customer Insights</span>
            <span className="transition-transform group-open:rotate-180" style={{ fontSize: 12, color: "#9CA3AF" }}>▾</span>
          </summary>
          <button
            onClick={() => { setEditing(topAgent); setShowModal(true); }}
            className="w-full text-left"
            style={{
              display: "flex", alignItems: "center", gap: 12,
              background: "#fff", border: "1px solid #E9ECF0", borderTop: "none",
              borderRadius: "0 0 14px 14px", padding: "14px 16px", cursor: "pointer",
            }}
          >
            <div style={{
              flex: "0 0 auto", width: 44, height: 44, borderRadius: "50%",
              background: avatarColor(topAgent.name || ""), color: "#fff",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 16, fontWeight: 700,
            }}>
              {initials(topAgent.name || "")}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <p style={{ fontSize: 9.5, fontWeight: 700, color: "#A8843F", letterSpacing: "0.06em", textTransform: "uppercase" }}>★ Top customer</p>
              <p className="break-words" style={{ fontSize: 15, fontWeight: 700, color: "#0F172A", lineHeight: 1.2 }}>{topAgent.name}</p>
              <p className="break-words" style={{ fontSize: 12, color: "#6B7280", marginTop: 2 }}>
                {canViewRevenue
                  ? `Highest lifetime spend · ${money(topAgent.totalSpent || 0)}`
                  : `Most orders · ${topAgent.totalOrders} order${topAgent.totalOrders !== 1 ? "s" : ""}`}
                {canViewRevenue && topPct > 0 && ` · ${topPct}% of revenue`}
              </p>
            </div>
            <span style={{ flex: "0 0 auto", fontSize: 18, color: "#CBD5E1" }}>›</span>
          </button>
        </details>
      )}

      {/* ── Body grid: groups rail + table ─────────────────────────────────── */}
      {agents.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-[18px] items-start">

          {/* Groups rail (desktop; mobile uses the group selector in the toolbar) */}
          <div className="hidden md:block" style={{ background: "#fff", border: "1px solid var(--border-subtle)", borderRadius: 14, padding: 14 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 6px 10px" }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: "#6B7280", letterSpacing: "0.08em", textTransform: "uppercase" }}>Groups</span>
              <button onClick={() => { setEditingTeam(null); setShowTeamModal(true); }}
                style={{ fontSize: 11.5, fontWeight: 600, color: "var(--accent)", background: "none", border: "none", cursor: "pointer" }}>
                + New
              </button>
            </div>

            {/* All customers */}
            <GItem
              label="All customers"
              count={agents.length}
              active={selectedGroup === null}
              onClick={() => setSelectedGroup(null)}
            />

            {/* User-defined groups */}
            {sortedTeams.map((team) => {
              const cnt = (team.members || []).filter((id) => agents.find((a) => a.id === id)).length;
              return (
                <GItem
                  key={team.id}
                  label={team.name}
                  count={cnt}
                  active={selectedGroup === team.id}
                  onClick={() => setSelectedGroup(team.id)}
                  badge={team.partnerDiscount?.active ? `${team.partnerDiscount.percent}% off` : null}
                  onEdit={() => { setEditingTeam(team); setShowTeamModal(true); }}
                />
              );
            })}

            {/* Empty groups state */}
            {teams.length === 0 && (
              <div style={{ marginTop: 6, padding: 14, border: "1.5px dashed var(--border)", borderRadius: 9, textAlign: "center" }}>
                <p style={{ fontSize: 12, color: "#0F172A", fontWeight: 600 }}>No groups yet</p>
                <p style={{ fontSize: 11, color: "#9CA3AF", marginTop: 3 }}>Create groups to segment your customers.</p>
              </div>
            )}

            {/* Uncategorized */}
            <GItem
              label="Uncategorized"
              count={uncategorizedCount}
              active={selectedGroup === "uncategorized"}
              onClick={() => setSelectedGroup("uncategorized")}
              muted
            />
          </div>

          {/* Table area */}
          <div>
            {/* Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 mb-3">
              {/* Search */}
              <div className="w-full sm:w-auto sm:flex-1 sm:max-w-[420px] h-11 sm:h-9" style={{
                display: "flex", alignItems: "center", gap: 9,
                padding: "0 14px",
                background: "#fff", border: "1px solid var(--border-subtle)", borderRadius: 9,
              }}>
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" style={{ color: "#9CA3AF", flexShrink: 0 }}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
                </svg>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name, email, or company…"
                  className="text-base sm:text-[13px]"
                  style={{ flex: 1, minWidth: 0, border: "none", outline: "none", color: "#0F172A", background: "transparent", fontFamily: "inherit" }}
                />
              </div>

              {/* Sort */}
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}
                className="w-full sm:w-auto h-11 sm:h-9 text-base sm:text-[12.5px]"
                style={{
                  padding: "0 14px", background: "#fff",
                  border: "1px solid var(--border-subtle)", borderRadius: 9,
                  color: "#0F172A", cursor: "pointer",
                  fontFamily: "inherit", outline: "none",
                }}>
                <option value="orders">Sort: Most orders</option>
                <option value="revenue">Sort: Most revenue</option>
                <option value="az">Sort: A → Z</option>
                <option value="recent">Sort: Recently added</option>
                <option value="active">Sort: Recently active</option>
              </select>

              {/* Group filter dropdown */}
              <select
                value={selectedGroup === null ? "" : selectedGroup}
                onChange={(e) => setSelectedGroup(e.target.value === "" ? null : e.target.value)}
                className="w-full sm:w-auto h-11 sm:h-9 text-base sm:text-[12.5px]"
                style={{
                  padding: "0 14px", background: "#fff",
                  border: "1px solid var(--border-subtle)", borderRadius: 9,
                  color: "#0F172A", cursor: "pointer",
                  fontFamily: "inherit", outline: "none",
                }}>
                <option value="">Group: All</option>
                {sortedTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                <option value="uncategorized">Uncategorized</option>
              </select>
            </div>

            {/* Table */}
            {filtered.length === 0 ? (
              <div style={{ background: "#fff", border: "1.5px dashed var(--border)", borderRadius: 14, padding: "32px 24px", textAlign: "center" }}>
                <p style={{ fontSize: 15, fontWeight: 600, color: "#0F172A", marginBottom: 6 }}>No customers match this filter</p>
                <button
                  onClick={() => { setSearch(""); setSelectedGroup(null); }}
                  style={{ fontSize: 13, color: "var(--accent)", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
                  Clear filters
                </button>
              </div>
            ) : (
              <>
              <div className="hidden md:block" style={{ background: "#fff", border: "1px solid var(--border-subtle)", borderRadius: 14, overflow: "hidden" }}>
                {/* Table header */}
                <div style={{
                  display: "grid", gridTemplateColumns: COLS,
                  padding: "10px 16px", background: "var(--bg-subtle)",
                  borderBottom: "1px solid var(--border-subtle)", gap: 10,
                }}>
                  {["Customer","Company","Group","Orders", ...(canViewRevenue ? ["Revenue"] : []),"Portal",""].map((h, i) => (
                    <span key={i} style={{ fontSize: 10.5, fontWeight: 700, color: "#6B7280", letterSpacing: "0.07em", textTransform: "uppercase" }}>
                      {h}
                    </span>
                  ))}
                </div>

                {/* Table rows */}
                {filtered.map((agent) => {
                  const groupName = agentGroupName(agent.id);
                  return (
                    <div
                      key={agent.id}
                      onClick={() => { setEditing(agent); setShowModal(true); }}
                      style={{
                        display: "grid", gridTemplateColumns: COLS,
                        padding: "11px 16px", gap: 10, alignItems: "center",
                        borderBottom: "1px solid #F4F6F8", transition: "background .1s",
                        cursor: "pointer",
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.background = "var(--bg-subtle)"}
                      onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
                    >
                      {/* Customer: avatar + name + email */}
                      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                        <div style={{
                          width: 30, height: 30, borderRadius: "50%",
                          background: avatarColor(agent.name || ""),
                          color: "#fff", fontSize: 10.5, fontWeight: 700,
                          display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                        }}>
                          {initials(agent.name || "?")}
                        </div>
                        <div className="min-w-0">
                          <p style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }} className="truncate">{agent.name}</p>
                          <p style={{ fontSize: 11.5, color: "#9CA3AF" }} className="truncate">{agent.email}</p>
                        </div>
                      </div>

                      {/* Company */}
                      <p style={{ fontSize: 12.5, color: "#4B5261" }} className="truncate">{agent.company || "—"}</p>

                      {/* Group pill */}
                      <div>
                        {groupName ? (
                          <span style={{
                            display: "inline-flex", alignItems: "center",
                            padding: "2px 9px", borderRadius: 99,
                            fontSize: 10.5, fontWeight: 600,
                            background: "var(--accent-50)", color: "var(--info-text, #1E5A8A)",
                            border: "1px solid var(--accent-100)",
                          }}>
                            {groupName}
                          </span>
                        ) : (
                          <span style={{ fontSize: 12, color: "#9CA3AF" }}>—</span>
                        )}
                      </div>

                      {/* Orders */}
                      <p style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>{agent.totalOrders || 0}</p>

                      {/* Revenue */}
                      {canViewRevenue && (
                        <p style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>
                          {money(agent.totalSpent || 0)}
                        </p>
                      )}

                      {/* Portal status */}
                      <div style={{ minWidth: 0 }}>
                        <PortalChip status={agent.portalStatus} />
                        {agent.lastLoginAt && (
                          <p style={{ fontSize: 10.5, color: "#9CA3AF", marginTop: 3 }} className="truncate">
                            {new Date(agent.lastLoginAt).toLocaleDateString()}
                          </p>
                        )}
                      </div>

                      {/* Delete + chevron */}
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
                        <button
                          title="Delete customer"
                          onClick={(e) => { e.stopPropagation(); deleteAgent(agent); }}
                          style={{ color: "#C0C6CF", padding: 4, borderRadius: 6, lineHeight: 0, background: "transparent", border: "none", cursor: "pointer" }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = "#DC2626"; e.currentTarget.style.background = "#FEE2E2"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = "#C0C6CF"; e.currentTarget.style.background = "transparent"; }}>
                          <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                        <span style={{ color: "#D1D5DB", fontSize: 18, lineHeight: 1 }}>›</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* ── Mobile: customer list (one container, separated rows) ── */}
              <div className="md:hidden bg-white overflow-hidden" style={{ border: "1px solid var(--border-subtle)", borderRadius: 14 }}>
                {filtered.map((agent) => {
                  const groupName = agentGroupName(agent.id);
                  return (
                    <button
                      key={agent.id}
                      onClick={() => { setEditing(agent); setShowModal(true); }}
                      className="w-full text-left flex items-start gap-3 px-4 py-3 border-b last:border-b-0 active:bg-gray-50"
                      style={{ borderColor: "#F4F6F8" }}>
                      <div className="flex-shrink-0 rounded-full flex items-center justify-center text-white font-bold"
                        style={{ width: 40, height: 40, background: avatarColor(agent.name || ""), fontSize: 14 }}>
                        {initials(agent.name || "?")}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#0F172A] truncate" style={{ fontSize: 15 }}>{agent.name}</p>
                        <p className="text-gray-400 truncate" style={{ fontSize: 13 }}>{agent.company || agent.email}</p>
                        <div className="flex items-center gap-x-2 gap-y-1 mt-1.5 flex-wrap" style={{ fontSize: 12.5, color: "#6B7280" }}>
                          {groupName && (
                            <span style={{
                              display: "inline-flex", alignItems: "center", padding: "2px 9px", borderRadius: 99,
                              fontSize: 11, fontWeight: 600, background: "var(--accent-50)",
                              color: "var(--info-text, #1E5A8A)", border: "1px solid var(--accent-100)",
                            }}>{groupName}</span>
                          )}
                          <span>{agent.totalOrders || 0} order{(agent.totalOrders || 0) !== 1 ? "s" : ""}</span>
                          {canViewRevenue && <span>· {money(agent.totalSpent || 0)}</span>}
                          <PortalChip status={agent.portalStatus} />
                        </div>
                      </div>
                      <span className="flex-shrink-0 self-center text-gray-300" style={{ fontSize: 22, lineHeight: 1 }}>›</span>
                    </button>
                  );
                })}
              </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onImported={(count) => { if (count > 0) loadAll(); }}
        />
      )}
      {showModal && (
        <CustomerModal
          agent={editing}
          teams={teams}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSaved={handleSaved}
          onDelete={deleteAgent}
        />
      )}
      {showTeamModal && (
        <TeamGroupModal
          group={editingTeam}
          allAgents={agents}
          onClose={() => { setShowTeamModal(false); setEditingTeam(null); }}
          onSaved={(saved) => {
            if (editingTeam) {
              setTeams((prev) => prev.map((t) => t.id === saved.id ? saved : t));
            } else {
              setTeams((prev) => [...prev, saved]);
            }
            setShowTeamModal(false);
            setEditingTeam(null);
          }}
        />
      )}
      {showDuplicates && (
        <DuplicatesModal
          clusters={duplicates}
          onClose={() => setShowDuplicates(false)}
          onMerged={() => { setShowDuplicates(false); loadAll(); }}
        />
      )}
    </div>
  );
}

// ─── Group rail item ──────────────────────────────────────────────────────────
function GItem({ label, count, active, onClick, muted, onEdit, badge }) {
  return (
    <div
      onClick={onClick}
      style={{
        display: "flex", alignItems: "center", gap: 6,
        padding: "8px 10px", borderRadius: 8, cursor: "pointer",
        background: active ? "var(--accent-50)" : "transparent",
        transition: "background .1s",
      }}
      onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = "var(--bg-subtle)"; }}
      onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = "transparent"; }}
    >
      <span style={{
        flex: 1, fontSize: 13, fontWeight: active ? 600 : 500,
        color: muted ? "#9CA3AF" : active ? "var(--info-text, #1E5A8A)" : "#0F172A",
        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
      }}>
        {label}
      </span>
      {/* Partner rate badge — makes discounted teams visible at a glance. */}
      {badge && (
        <span style={{
          fontSize: 9.5, fontWeight: 700, color: "#15803D", background: "#F0FDF4",
          border: "1px solid #BBF7D0", borderRadius: 99, padding: "1px 5px", flexShrink: 0,
        }}>
          {badge}
        </span>
      )}
      <span style={{ fontSize: 11, fontWeight: 600, color: active ? "var(--accent)" : "#9CA3AF" }}>
        {count}
      </span>
      {onEdit && (
        <button
          onClick={(e) => { e.stopPropagation(); onEdit(); }}
          title="Edit team & partner pricing"
          style={{
            border: "none", background: "transparent", cursor: "pointer",
            color: "#9CA3AF", padding: 0, display: "flex", alignItems: "center", flexShrink: 0,
          }}
        >
          <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
          </svg>
        </button>
      )}
    </div>
  );
}
