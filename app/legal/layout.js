import Link from "next/link";
import { operatorLine } from "@/lib/legal/entity";

export default function LegalLayout({ children }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-100">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold text-gray-700 hover:text-gray-900 transition-colors">
            KyoriaOS
          </Link>
          <div className="flex items-center gap-3 text-xs text-gray-400 flex-wrap justify-end">
            <Link href="/legal" className="hover:text-gray-600 transition-colors">All</Link>
            <Link href="/terms" className="hover:text-gray-600 transition-colors">Terms</Link>
            <Link href="/privacy" className="hover:text-gray-600 transition-colors">Privacy</Link>
            <Link href="/legal/acceptable-use" className="hover:text-gray-600 transition-colors">Acceptable Use</Link>
            <Link href="/legal/content-safety" className="hover:text-gray-600 transition-colors">Content Safety</Link>
            <Link href="/legal/media-policy" className="hover:text-gray-600 transition-colors">Media</Link>
            <Link href="/legal/payments" className="hover:text-gray-600 transition-colors">Payments</Link>
            <Link href="/legal/billing" className="hover:text-gray-600 transition-colors">Billing</Link>
            <Link href="/legal/portal" className="hover:text-gray-600 transition-colors">Portal</Link>
            <Link href="/legal/dpa" className="hover:text-gray-600 transition-colors">DPA</Link>
            <Link href="/sms-consent" className="hover:text-gray-600 transition-colors">SMS</Link>
            <Link href="/cookies" className="hover:text-gray-600 transition-colors">Cookies</Link>
          </div>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-12">
        {children}
      </main>
      <footer className="border-t border-gray-100 mt-16 py-8">
        <div className="max-w-3xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-gray-400">
          <span>{operatorLine()}</span>
          <div className="flex items-center gap-4">
            <Link href="/legal" className="hover:text-gray-600 transition-colors">All Policies</Link>
            <Link href="/privacy" className="hover:text-gray-600 transition-colors">Privacy</Link>
            <Link href="/terms" className="hover:text-gray-600 transition-colors">Terms</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
