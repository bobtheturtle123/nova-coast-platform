"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import SuperadminMfaGate from "@/components/SuperadminMfaGate";

const NAV = [
  { href: "/superadmin",               label: "Overview",      icon: "⬛" },
  { href: "/superadmin/tenants",       label: "Accounts",      icon: "🏢" },
  { href: "/superadmin/economics",     label: "Tenant Economics", icon: "📊" },
  { href: "/superadmin/costs",         label: "Operating Costs",  icon: "💸" },
  { href: "/superadmin/usage",         label: "Usage",         icon: "📈" },
  { href: "/admin/storage",            label: "Storage",       icon: "🗄️" },
  { href: "/superadmin/diagnostics",   label: "Diagnostics",   icon: "🚨" },
  { href: "/superadmin/audit",         label: "Audit Log",     icon: "📜" },
  { href: "/superadmin/promo-codes",   label: "Promo Codes",   icon: "🎁" },
];

export default function SuperadminLayout({ children }) {
  const router   = useRouter();
  const pathname = usePathname();
  const [user,     setUser]     = useState(undefined);
  const [isSuper,  setIsSuper]  = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) { router.push("/auth/login"); return; }
      // Authorize via a VERIFIED SERVER CALL — not a client-side email/claim
      // comparison. /api/superadmin/me runs the full server authorization model
      // (email allowlist OR role claim + UID allowlist), so an email-authorized
      // owner without the custom claim is correctly admitted. 2FA + per-route
      // isSuperAdminVerified still gate every piece of data below this shell.
      try {
        const token = await u.getIdToken();
        const res = await fetch("/api/superadmin/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) { router.push("/"); return; }
        const data = await res.json();
        if (!data?.authorized) { router.push("/"); return; }
        setUser(u);
        setIsSuper(true);
      } catch {
        router.push("/");
      }
    });
    return unsub;
  }, [router]);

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
          {NAV.map((item) => {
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
