import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Cookie Policy — KyoriaOS",
  description: "How KyoriaOS uses cookies and similar technologies.",
  alternates: { canonical: "https://kyoriaos.com/cookies" },
  robots: { index: false, follow: false },
};

export default function CookiesPage() {
  return <LegalDoc slug="cookies" />;
}
