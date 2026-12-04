"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Icon paths lifted from the approved reference so the sidebar matches exactly.
const PATHS = {
  house:    '<path d="m3 10 9-7 9 7v11H3zM9 21v-8h6v8"/>',
  leads:    '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/><circle cx="12" cy="12" r="8"/>',
  signout:  '<path d="M9 4H4v16h5m5-12 4 4-4 4m-6-4h10"/>',
};
function Icon({ name, size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] || "" }} />
  );
}

// The persistent-sidebar shell for the whole agent/client portal. Server
// `layout.js` wraps every agent page in this; branding (name/logo/primary)
// comes from the tenant. On the pre-auth screens (login/register/verify/…) we
// render the page bare — no sidebar — because the agent isn't signed in yet.
export default function AgentPortalShell({ slug, brand, bookHref, children }) {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const [unread, setUnread] = useState(null);

  const onAuthScreen = /\/agent\/(login|register|signup|sign-up|verify|reset)/.test(pathname || "");

  const base       = `/${slug}/agent`;
  const name       = brand?.name || "Client Portal";
  const logo       = brand?.logoUrl || null;
  const primary    = brand?.primary || "#337dd0";
  const initial    = (name?.[0] || "C").toUpperCase();

  // Lazy, non-blocking unread-leads count for the Leads nav badge. Reads the
  // httpOnly session to get this agent's token, then asks the leads endpoint.
  useEffect(() => {
    if (onAuthScreen) return;
    let active = true;
    (async () => {
      try {
        const s = await fetch(`/api/${slug}/agent/session`);
        if (!s.ok) return;
        const { accessToken } = await s.json();
        if (!accessToken) return;
        const r = await fetch(`/api/${slug}/agent/leads?token=${encodeURIComponent(accessToken)}`);
        if (!r.ok) return;
        const d = await r.json();
        if (active && typeof d.unread === "number") setUnread(d.unread);
      } catch {}
    })();
    return () => { active = false; };
  }, [slug, onAuthScreen, pathname]);

  if (onAuthScreen) return <>{children}</>;

  // Active-tab logic. Listings owns the hub AND individual listing detail pages;
  // Leads and Settings own their dedicated routes.
  const isLeads    = pathname?.startsWith(`${base}/leads`);
  const isSettings = pathname?.startsWith(`${base}/settings`);
  const isListings = !isLeads && !isSettings;

  const navItems = [
    { key: "Listings", icon: "house",    href: base,              active: isListings },
    { key: "Leads",    icon: "leads",    href: `${base}/leads`,   active: isLeads, count: unread },
    { key: "Settings", icon: "settings", href: `${base}/settings`, active: isSettings },
  ];

  async function handleLogout() {
    setLoggingOut(true);
    try {
      const { auth }    = await import("@/lib/firebase");
      const { signOut } = await import("firebase/auth");
      await signOut(auth).catch(() => {});
    } catch {}
    await fetch(`/api/${slug}/agent/session`, { method: "DELETE" }).catch(() => {});
    window.location.replace(`${base}/login`);
  }

  const crumb = isLeads ? "Leads" : isSettings ? "Settings" : "Listings";

  return (
    <div className="kportal" style={{ "--blue": primary }}>
      <div className="app">
        <aside className="side">
          <div className="brand">
            <Link href={base} aria-label={name}>
              <div className="logo">{logo ? <img src={logo} alt={name} /> : initial}</div>
              <div>
                <b>{name}</b>
                <small>Client Portal</small>
              </div>
            </Link>
          </div>

          <nav>
            {navItems.map((item) => (
              <Link key={item.key} href={item.href}
                className={`nav ${item.active ? "active" : ""}`} aria-label={item.key}>
                <Icon name={item.icon} />
                <span>{item.key}</span>
                {item.key === "Leads" && item.count != null && (
                  <span className="navcount">{item.count}</span>
                )}
              </Link>
            ))}
          </nav>

          <Link href={bookHref || `/${slug}/book`} className="button primary" aria-label="Book New Shoot">
            <span>Book New Shoot</span>
            <b style={{ fontSize: 18, lineHeight: 1 }}>+</b>
          </Link>

          <div className="sidebottom">
            <Link href={`${base}/settings`} className="profile" aria-label="My account">
              <div className="avatar">{initial}</div>
              <div className="profiletext">
                <b style={{ fontSize: 11 }}>My Account</b>
                <small>Client profile</small>
              </div>
            </Link>
            <button className="nav" onClick={handleLogout} disabled={loggingOut}
              aria-label="Sign out" style={{ fontSize: 11, marginTop: 6 }}>
              <Icon name="signout" size={16} />
              <span>{loggingOut ? "Signing out…" : "Sign out"}</span>
            </button>
            <div className="legal">
              <a href="/legal/privacy">Privacy</a> · <a href="/legal/cookies">Cookies</a>
            </div>
          </div>
        </aside>

        <div className="workspace">
          <div className="top">
            <span>Client Portal / {crumb}</span>
          </div>
          <main className="main">{children}</main>
          <div className="footer">Powered by <b>KyoriaOS</b></div>
        </div>
      </div>
    </div>
  );
}
