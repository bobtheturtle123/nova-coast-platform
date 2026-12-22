import { getTenantBySlug, getTenantForm, getTenantCatalog } from "@/lib/tenants";
import { resolveNewPaymentContext } from "@/lib/paymentArchitecture";

export async function GET(req, { params }) {
  const tenant = await getTenantBySlug(params.slug);
  if (!tenant) return Response.json({ error: "Not found" }, { status: 404 });

  // Optional ?form=<slug> restricts the catalog to that booking form's
  // categories/product types — so the Services stage of a form flow shows the
  // same filtered catalog the form entry does. No param → full catalog.
  const formSlug = new URL(req.url).searchParams.get("form");
  const form = formSlug ? await getTenantForm(tenant.id, formSlug) : null;

  const catalog = await getTenantCatalog(tenant.id, form);

  // Payment architecture for NEW bookings. For DIRECT charges the PaymentIntent
  // is created ON the tenant's connected account, so the checkout must init
  // Stripe.js with { stripeAccount } or confirmPayment throws "No such
  // payment_intent". The acct_… id is public (not a secret); only exposed for
  // direct. Legacy charges live on the platform → null (shared platform key).
  const payCtx = resolveNewPaymentContext(tenant);
  const payments = {
    architecture: payCtx.architecture,
    stripeAccountId: payCtx.architecture === "direct" ? (payCtx.connectedAccountId || null) : null,
  };

  return Response.json({ ...catalog, payments });
}
