import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Client Terms — KyoriaOS",
  description: "Terms for clients booking and receiving media through a studio on KyoriaOS.",
  alternates: { canonical: "https://kyoriaos.com/legal/client" },
  robots: { index: false, follow: false },
};

export default function ClientTermsPage() {
  return <LegalDoc slug="client" />;
}
