import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Terms of Service — KyoriaOS",
  description: "Terms governing use of the KyoriaOS platform.",
  alternates: { canonical: "https://kyoriaos.com/terms" },
  // Draft pending legal review + operator decision. Flip to index:true on publication.
  robots: { index: false, follow: false },
};

export default function TermsPage() {
  return <LegalDoc slug="terms" />;
}
