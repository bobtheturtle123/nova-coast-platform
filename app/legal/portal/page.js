import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Agent & Client Portal Terms — KyoriaOS",
  description: "Terms for agents and clients who access galleries and portals hosted on KyoriaOS.",
  alternates: { canonical: "https://kyoriaos.com/legal/portal" },
  robots: { index: false, follow: false },
};

export default function PortalPage() {
  return <LegalDoc slug="portal" />;
}
