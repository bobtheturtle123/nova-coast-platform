import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Privacy Policy — KyoriaOS",
  description: "How KyoriaOS collects, uses, and protects your information.",
  alternates: { canonical: "https://kyoriaos.com/privacy" },
  robots: { index: false, follow: false },
};

export default function PrivacyPolicyPage() {
  return <LegalDoc slug="privacy" />;
}
