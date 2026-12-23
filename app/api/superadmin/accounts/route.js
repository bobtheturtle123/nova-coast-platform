import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import { accountOf, isPayingTenant, CLASSIFICATIONS } from "@/lib/accountClassification";
import { monthlyStorageCostUsd } from "@/lib/storage";
import { PLANS } from "@/lib/tenants";

// GET /api/superadmin/accounts
// Roster with search, classification/status/plan filters, sort and pagination.
// Read-only. Per-row: classification, state, storage bytes + est. monthly cost,
// est. subscription revenue, team/user count, protection + paying flags.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.TENANTS_VIEW);
  if (!gate.ok) return gate.response;

  const url = new URL(req.url);
  const q          = (url.searchParams.get("q") || "").trim().toLowerCase();
  const fClass     = url.searchParams.get("classification") || "";   // one of CLASSIFICATIONS or ""
  const fStatus    = url.searchParams.get("status") || "";           // active|suspended|archived|subscription status
  const fPlan      = url.searchParams.get("plan") || "";
  const sort       = url.searchParams.get("sort") || "createdAt";     // createdAt|name|storage|revenue
  const dir        = url.searchParams.get("dir") === "asc" ? 1 : -1;
  const page       = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const pageSize   = Math.min(200, Math.max(10, Number(url.searchParams.get("pageSize")) || 50));

  const snap = await adminDb.collection("tenants").orderBy("createdAt", "desc").limit(500).get();

  // Enrich each tenant. Team count via a cheap aggregation per tenant.
  const rows = await Promise.all(snap.docs.map(async (d) => {
    const t = { id: d.id, ...d.data() };
    const acct = accountOf(t);
    const storageBytes = Math.max(0, t.storage?.totalBytes || 0);
    const planKey = t.permanentPlan || t.subscriptionPlan || "solo";
    const plan = PLANS[planKey] || null;
    const estRevenueUsd = isPayingTenant(t) && plan ? plan.price : 0;
    let userCount = null;
    try { userCount = (await d.ref.collection("team").count().get()).data().count; } catch {}
    return {
      id:                 t.id,
      businessName:       t.businessName || null,
      email:              t.email || null,
      slug:               t.slug || null,
      subscriptionStatus: t.subscriptionStatus || null,
      subscriptionPlan:   planKey,
      permanentPlan:      t.permanentPlan || null,
      createdAt:          t.createdAt?.toDate?.()?.toISOString?.() ?? null,
      classification:     acct.classification,
      state:              acct.state,
      protected:          acct.protected,
      complimentary:      acct.complimentary,
      paying:             isPayingTenant(t),
      archivedAt:         acct.archivedAt,
      storageBytes,
      storageMonthlyUsd:  Math.round(monthlyStorageCostUsd(storageBytes) * 100) / 100,
      estRevenueUsd,
      userCount,
    };
  }));

  // Filter in memory (classification/state aren't indexed; dataset is bounded).
  let filtered = rows;
  if (q)       filtered = filtered.filter((r) => `${r.businessName || ""} ${r.email || ""} ${r.slug || ""} ${r.id}`.toLowerCase().includes(q));
  if (fClass)  filtered = filtered.filter((r) => r.classification === fClass);
  if (fPlan)   filtered = filtered.filter((r) => r.subscriptionPlan === fPlan);
  if (fStatus) {
    filtered = filtered.filter((r) =>
      r.state === fStatus || r.subscriptionStatus === fStatus);
  }

  // Sort.
  const cmp = {
    name:     (a, b) => String(a.businessName || "").localeCompare(String(b.businessName || "")),
    storage:  (a, b) => a.storageBytes - b.storageBytes,
    revenue:  (a, b) => a.estRevenueUsd - b.estRevenueUsd,
    createdAt:(a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0),
  }[sort] || null;
  if (cmp) filtered = filtered.slice().sort((a, b) => cmp(a, b) * dir);

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  // Lightweight roster-wide summary for header chips.
  const summary = {
    total: rows.length,
    byClassification: Object.fromEntries(CLASSIFICATIONS.map((c) => [c, rows.filter((r) => r.classification === c).length])),
    paying: rows.filter((r) => r.paying).length,
    protectedCount: rows.filter((r) => r.protected).length,
    archived: rows.filter((r) => r.state === "archived").length,
    totalStorageBytes: rows.reduce((s, r) => s + r.storageBytes, 0),
  };

  return Response.json({ rows: pageRows, total, page, pageSize, summary });
}
