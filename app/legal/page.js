import Link from "next/link";
import { listDocuments } from "@/lib/legal/registry";

export const metadata = {
  title: "Legal & Policies — KyoriaOS",
  description: "All KyoriaOS legal documents and policies.",
  alternates: { canonical: "https://kyoriaos.com/legal" },
  robots: { index: false, follow: false },
};

// Maps each registry document slug to the public route that renders it.
const ROUTE_BY_SLUG = {
  terms: "/terms",
  privacy: "/privacy",
  cookies: "/cookies",
  messaging: "/sms-consent",
  "prohibited-content": "/legal/content-safety",
  "acceptable-use": "/legal/acceptable-use",
  "media-policy": "/legal/media-policy",
  dpa: "/legal/dpa",
  payments: "/legal/payments",
  billing: "/legal/billing",
  portal: "/legal/portal",
  client: "/legal/client",
  copyright: "/legal/copyright",
};

export default function LegalIndexPage() {
  const docs = listDocuments()
    .map((d) => ({ ...d, href: ROUTE_BY_SLUG[d.slug] }))
    .filter((d) => d.href);

  return (
    <article className="prose prose-sm prose-gray max-w-none">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Legal &amp; Policies</h1>
      <p className="text-sm text-gray-400 mb-8">
        The agreements and policies that govern use of KyoriaOS.
      </p>

      <ul className="not-prose space-y-2">
        {docs.map((d) => (
          <li key={d.slug}>
            <Link
              href={d.href}
              className="flex items-center justify-between rounded-lg border border-gray-100 bg-white px-4 py-3 hover:border-gray-200 transition-colors"
            >
              <span className="text-sm font-medium text-gray-800">{d.title}</span>
              {d.status === "draft" && (
                <span className="text-[11px] uppercase tracking-wide text-amber-600 font-semibold">
                  Draft
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}
