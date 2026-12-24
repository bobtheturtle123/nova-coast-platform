import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Payment Processing Terms — KyoriaOS",
  description: "How client payments are processed through Stripe Connect and who bears seller responsibilities.",
  alternates: { canonical: "https://kyoriaos.com/legal/payments" },
  robots: { index: false, follow: false },
};

export default function PaymentsPage() {
  return <LegalDoc slug="payments" />;
}
