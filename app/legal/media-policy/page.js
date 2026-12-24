import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Media Storage & Retention Policy — KyoriaOS",
  description: "How KyoriaOS stores media and how long files are retained.",
  alternates: { canonical: "https://kyoriaos.com/legal/media-policy" },
  robots: { index: false, follow: false },
};

export default function MediaPolicyPage() {
  return <LegalDoc slug="media-policy" />;
}
