import LegalDoc from "@/components/LegalDoc";

export const metadata = {
  title: "Copyright & DMCA Policy — KyoriaOS",
  description: "How to report copyright infringement and the role of the designated agent.",
  alternates: { canonical: "https://kyoriaos.com/legal/copyright" },
  robots: { index: false, follow: false },
};

export default function CopyrightPage() {
  return <LegalDoc slug="copyright" />;
}
