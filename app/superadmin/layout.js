"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import SuperadminMfaGate from "@/components/SuperadminMfaGate";

// Each item is shown only when the caller holds `cap` (from /api/superadmin/me),
// or always when `ownerOnly` and the caller is the Platform Owner. The server
// still enforces every route via requireAdmin(cap) — this only hides nav the
// user can't use. Items without a cap are visible to any authorized admin.
const NAV = [
  { href: "/superadmin",               label: "Overview",         icon: "⬛", cap: "finance.view" },
  { href: "/superadmin/accounts",      label: "Accounts",         icon: "🏢", cap: "tenants.view" },
  { href: "/superadmin/tenants",       label: "Account Plans",    icon: "🧾", cap: "tenants.view" },
  { href: "/superadmin/billing",       label: "Billing",          icon: "💳", cap: "finance.view" },
  { href: "/superadmin/economics",     label: "Tenant Economics", icon: "📊", cap: "finance.view" },
  { href: "/superadmin/costs",         label: "Operating Costs",  icon: "💸", cap: "finance.view" },
  { href: "/superadmin/usage",         label: "Usage",            icon: "📈", cap: "usage.view" },
  { href: "/superadmin/storage",       label: "Storage",          icon: "🗄️", cap: "storage.view" },
  { href: "/superadmin/diagnostics",   label: "Diagnostics",      icon: "🚨", cap: "diagnostics.view" },
  { href: "/superadmin/audit",         label: "Audit Log",        icon: "📜", cap: "audit.view" },
  { href: "/superadmin/admins",        label: "Administrators",   icon: "👤", ownerOnly: true },
  { href: "/superadmin/promo-codes",   label: "Promo Codes",      icon: "🎁", cap: "tenants.edit" },
];

export default function SuperadminLayout({ children }) {
  const router   = useRouter();
  const pathname = usePathname();
  const [user,     setUser]     = useState(undefined);
  const [isSuper,  setIsSuper]  = useState(false);
  const [caps,     setCaps]     = useState([]);
  const [isOwner,  setIsOwner]  = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) { router.push("/auth/login"); return; }
      // Authorize via a VERIFIED SERVER CALL — not a client-side email/claim
      // comparison. /api/superadmin/me runs the full server authorization model
      // (owner allowlist OR stored _platformAdmins role) and returns the
      // caller's effective capabilities + owner flag, which we use to render the
      // nav. 2FA + per-route requireAdmin(cap) still gate every action server-side.
      try {
        const token = await u.getIdToken();
        const res = await fetch("/api/superadmin/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) { router.push("/"); return; }
        const data = await res.json();
        if (!data?.authorized) { router.push("/"); return; }
        setCaps(Array.isArray(data.caps) ? data.caps : []);
        setIsOwner(!!data.isOwner);
        setUser(u);
        setIsSuper(true);
      } catch {
        router.push("/");
      }
    });
    return unsub;
  }, [router]);

  const visibleNav = NAV.filter((item) => {
    if (isOwner) return true;             // owner sees everything
    if (item.ownerOnly) return false;     // owner-only items hidden for non-owners
    if (!item.cap) return true;           // uncapped items visible to any admin
    return caps.includes(item.cap);
  });

  if (user === undefined) return (
    <div className="min-h-screen bg-cream flex items-center justify-center">
      <div className="w-6 h-6 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );
  if (!isSuper) return null;

  return (
    <div className="min-h-screen bg-cream flex">
      <aside className="w-56 bg-[#3486cf] flex-shrink-0 flex flex-col">
        <div className="p-6 border-b border-white/10">
          <p className="font-display text-white text-sm tracking-widest uppercase">KyoriaOS</p>
          <p className="text-red-400/70 text-xs font-body mt-0.5">Superadmin</p>
        </div>
        <nav className="p-4 space-y-1 flex-1">
          {visibleNav.map((item) => {
            const active = pathname === item.href || (item.href !== "/superadmin" && pathname.startsWith(item.href));
            return (
              <Link key={item.href} href={item.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-sm text-sm font-body transition-colors
                  ${active ? "bg-white/10 text-white" : "text-white/60 hover:text-white hover:bg-white/5"}`}>
                <span>{item.icon}</span>{item.label}
              </Link>
            );
          })}
        </nav>
        <div className="p-4 border-t border-white/10 space-y-2">
          <Link href="/dashboard" className="flex items-center gap-2 text-xs text-white/70 hover:text-white transition-colors">
            <span>←</span> Tenant Dashboard
          </Link>
          <button onClick={() => auth.signOut().then(() => router.push("/auth/login"))}
            className="block text-xs text-white/40 hover:text-white/70 transition-colors">
            Sign out
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-auto">
        <SuperadminMfaGate>{children}</SuperadminMfaGate>
      </main>
    </div>
  );
}
