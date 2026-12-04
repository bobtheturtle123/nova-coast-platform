"use client";

import { useMemo, useState } from "react";

// Universal leads inbox for an agent: every inquiry a buyer sent through the
// contact form on ANY of this agent's property websites, tagged with the
// listing address it came from. Read/unread is toggled via the agent API.
export default function LeadsSection({ slug, token, leads: initialLeads, primary = "#3486cf", embedded = false }) {
  const [leads, setLeads] = useState(initialLeads || []);
  const [filter, setFilter] = useState("all"); // all | unread
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(null);

  const unreadCount = useMemo(() => leads.filter((l) => !l.read).length, [leads]);
  const shown = filter === "unread" ? leads.filter((l) => !l.read) : leads;

  async function setRead(id, read) {
    setBusy(id);
    // optimistic
    setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, read } : l)));
    try {
      await fetch(`/api/${slug}/agent/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, inquiryId: id, action: read ? "read" : "unread" }),
      });
    } catch {
      // revert on failure
      setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, read: !read } : l)));
    } finally {
      setBusy(null);
    }
  }

  function toggleOpen(lead) {
    const next = openId === lead.id ? null : lead.id;
    setOpenId(next);
    if (next && !lead.read) setRead(lead.id, true);
  }

  if (!leads.length) {
    return (
      <section className={embedded ? "" : "mt-10"}>
        {!embedded && <h2 className="font-display text-lg text-gray-900 mb-1">Leads</h2>}
        <div className="bg-white border border-gray-200 rounded-2xl p-6 text-center text-gray-400">
          <div className="w-11 h-11 rounded-2xl bg-gray-100 flex items-center justify-center mx-auto mb-2">
            <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" strokeWidth="1.6"><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
          </div>
          <p className="text-sm font-medium text-gray-500">No leads yet</p>
          <p className="text-xs mt-1">When someone messages you from one of your property websites, it&apos;ll show up here.</p>
        </div>
      </section>
    );
  }

  return (
    <section className={embedded ? "" : "mt-10"}>
      <div className={`flex items-center gap-3 mb-3 flex-wrap ${embedded ? "justify-end" : "justify-between"}`}>
        {!embedded && (
          <h2 className="font-display text-lg text-gray-900 flex items-center gap-2">
            Leads
            {unreadCount > 0 && (
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full text-white" style={{ background: primary }}>
                {unreadCount} new
              </span>
            )}
          </h2>
        )}
        <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5 text-xs font-medium">
          {["all", "unread"].map((f) => (
            <button key={f} onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-md capitalize transition-colors ${filter === f ? "bg-white shadow-sm text-gray-800" : "text-gray-500"}`}>
              {f}{f === "unread" && unreadCount > 0 ? ` (${unreadCount})` : ""}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {shown.map((l) => {
          const open = openId === l.id;
          return (
            <div key={l.id}
              className={`bg-white border rounded-xl overflow-hidden transition-colors ${l.read ? "border-gray-200" : "border-[#3486cf]/40 bg-[#F6FAFE]"}`}
              style={!l.read ? { borderColor: primary + "66" } : undefined}>
              <button onClick={() => toggleOpen(l)}
                className="w-full text-left px-4 py-3 flex items-start gap-3">
                {!l.read && <span className="mt-1.5 w-2 h-2 rounded-full flex-shrink-0" style={{ background: primary }} />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-sm truncate ${l.read ? "font-medium text-gray-700" : "font-semibold text-gray-900"}`}>{l.name || "Someone"}</span>
                    {l.createdAt && (
                      <span className="text-xs text-gray-400 flex-shrink-0">
                        {new Date(l.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                    )}
                  </div>
                  {l.address && <p className="text-xs text-gray-400 truncate mt-0.5">↳ {l.address}</p>}
                  {!open && <p className="text-xs text-gray-500 truncate mt-0.5">{l.message}</p>}
                </div>
                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" strokeWidth="2"
                  className={`flex-shrink-0 mt-0.5 transition-transform ${open ? "rotate-180" : ""}`}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {open && (
                <div className="px-4 pb-4 pt-1 border-t border-gray-100">
                  <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed mb-3">{l.message}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {l.email && (
                      <a href={`mailto:${l.email}${l.address ? `?subject=${encodeURIComponent("Re: " + l.address)}` : ""}`}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90"
                        style={{ background: primary }}>
                        ✉ Reply by Email
                      </a>
                    )}
                    {l.phone && (
                      <a href={`tel:${l.phone}`}
                        className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 transition-colors">
                        ☎ {l.phone}
                      </a>
                    )}
                    <button onClick={() => setRead(l.id, !l.read)} disabled={busy === l.id}
                      className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors ml-auto disabled:opacity-50">
                      {l.read ? "Mark unread" : "Mark read"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
