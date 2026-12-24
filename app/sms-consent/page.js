import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "SMS Consent — KyoriaOS",
  description: "How KyoriaOS handles SMS opt-in and transactional notifications.",
  alternates: { canonical: "https://kyoriaos.com/sms-consent" },
  robots: { index: false, follow: false },
};

export default function SmsConsentPage() {
  return <LegalDoc slug="messaging" />;
}
