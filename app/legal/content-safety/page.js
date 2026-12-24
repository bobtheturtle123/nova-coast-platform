import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Content Safety Policy — KyoriaOS",
  description: "Prohibited content, reporting, and the rights KyoriaOS reserves to act on reported material.",
  alternates: { canonical: "https://kyoriaos.com/legal/content-safety" },
  robots: { index: false, follow: false },
};

export default function ContentSafetyPage() {
  return <LegalDoc slug="prohibited-content" />;
}
