import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Acceptable Use Policy — KyoriaOS",
  description: "Rules for acceptable use of the KyoriaOS platform, including prohibited content and conduct.",
  alternates: { canonical: "https://kyoriaos.com/legal/acceptable-use" },
  robots: { index: false, follow: false },
};

export default function AcceptableUsePage() {
  return <LegalDoc slug="acceptable-use" />;
}
