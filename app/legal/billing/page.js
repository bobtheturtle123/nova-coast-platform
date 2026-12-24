import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Subscription & Refund Policy — KyoriaOS",
  description: "Subscription pricing, renewals, cancellation, and refunds.",
  alternates: { canonical: "https://kyoriaos.com/legal/billing" },
  robots: { index: false, follow: false },
};

export default function BillingPage() {
  return <LegalDoc slug="billing" />;
}
