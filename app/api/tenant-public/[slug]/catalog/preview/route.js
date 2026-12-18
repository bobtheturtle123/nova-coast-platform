import { adminAuth } from "@/lib/firebase-admin";
import { getTenantBySlug, getTenantCatalog, normalizeForm } from "@/lib/tenants";

// POST /api/tenant-public/[slug]/catalog/preview
// Form-builder ONLY. Resolves the tenant's catalog against an UNSAVED form config
// so the live editor preview reflects edits before they are persisted. Reuses the
// exact server-side resolution (getTenantCatalog → effectiveBookingConfig) so the
// preview can never drift from the real customer-facing flow.
//
// Strictly read-only + owner-scoped: it requires a valid dashboard session whose
// tenant matches the requested slug, and it returns nothing the public catalog
// endpoint wouldn't already expose — only the appearance/overrides overlay differs.
export async function POST(req, { params }) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let ctx;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.tenantId) return Response.json({ error: "Unauthorized" }, { status: 401 });
    ctx = { tenantId: decoded.tenantId };
  } catch {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) return Response.json({ error: "Not found" }, { status: 404 });
  // An owner may only preview their own tenant's forms.
  if (tenant.id !== ctx.tenantId) return Response.json({ error: "Forbidden" }, { status: 403 });

  let body = {};
  try { body = await req.json(); } catch { /* empty body → tenant defaults */ }

  // Normalize the unsaved form exactly as a saved form would be, so overlay logic
  // (inherit vs. override, appearance, reassurance, tri-bools) behaves identically.
  const form = body?.form ? normalizeForm(body.form.slug || "preview", body.form) : null;

  const catalog = await getTenantCatalog(tenant.id, form);
  return Response.json({ ...catalog, tenantId: tenant.id, slug: params.slug });
}
