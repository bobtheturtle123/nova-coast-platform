import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Data Processing Addendum — KyoriaOS",
  description: "How KyoriaOS processes personal data on behalf of its customers.",
  alternates: { canonical: "https://kyoriaos.com/legal/dpa" },
  robots: { index: false, follow: false },
};

export default function DPAPage() {
  return <LegalDoc slug="dpa" />;
}
