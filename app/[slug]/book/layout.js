import { getTenantBySlug } from "@/lib/tenants";
import { notFound } from "next/navigation";
import TenantBookHeader from "@/components/booking/TenantBookHeader";

// Per-tenant booking pages are near-duplicate templates that Google flags as
// "Duplicate without user-selected canonical." Keep them out of the index but
// let Googlebot follow their links. They are NOT blocked in robots.txt (so the
// crawler can read this tag) and are NOT listed in the sitemap.
export const metadata = {
  robots: { index: false, follow: true },
};

// Accessible foreground for text/icons placed ON the tenant's brand color.
// Uses WCAG relative luminance: light brand → dark text, dark brand → white.
// Keeps the solid primary button + step dots readable for every tenant color.
function onPrimaryColor(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return "#ffffff";
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const toLin = (v) => {
    const s = parseInt(v, 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * toLin(h.slice(0, 2)) + 0.7152 * toLin(h.slice(2, 4)) + 0.0722 * toLin(h.slice(4, 6));
  // Contrast vs white = 1.05/(L+0.05); vs dark(#0b1b2b,L≈0.012) = (L+0.05)/0.062.
  const contrastWhite = 1.05 / (L + 0.05);
  const contrastDark  = (L + 0.05) / 0.062;
  return contrastDark > contrastWhite ? "#0b1b2b" : "#ffffff";
}

export default async function TenantBookLayout({ children, params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) notFound();

  const primary   = tenant.branding?.primaryColor || "#3486cf";
  const onPrimary  = onPrimaryColor(primary);

  return (
    <div
      className="bkf-shell"
      style={{ "--color-primary": primary, "--on-primary": onPrimary }}
    >
      <TenantBookHeader tenant={tenant} />
      {children}
    </div>
  );
}
