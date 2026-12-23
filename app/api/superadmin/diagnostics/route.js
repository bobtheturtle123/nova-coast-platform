import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";

const STALE_HOURS = 24;

// GET /api/superadmin/diagnostics
// Operational health: critical payment/webhook/notification alerts, storage
// alerts, stale unpaid bookings (possible stuck/failed payments), and
// delinquent tenants. Read-only — surfaces data that already exists but had no
// screen. Each section degrades to an error string rather than a silent zero.
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.DIAGNOSTICS_VIEW);
  if (!gate.ok) return gate.response;

  const out = {};

  out.criticalAlerts = await safe(async () => {
    const snap = await adminDb.collection("_criticalAlerts").orderBy("createdAt", "desc").limit(100).get();
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id, type: x.type || null, tenantId: x.tenantId || null,
        bookingId: x.bookingId || null, paymentId: x.paymentId || null,
        message: x.message || "", at: iso(x.createdAt),
      };
    });
  });

  out.storageAlerts = await safe(async () => {
    const snap = await adminDb.collection("storageAlerts").orderBy("at", "desc").limit(100).get();
    return snap.docs.map((d) => {
      const x = d.data();
      return { id: d.id, tenantId: x.tenantId || null, level: x.level || null, message: x.message || "", bytes: Number(x.bytes) || 0, at: iso(x.at) };
    });
  });

  out.stalePendingPayments = await safe(async () => {
    const snap = await adminDb.collectionGroup("bookings").where("status", "==", "pending_payment").limit(300).get();
    const cutoff = Date.now() - STALE_HOURS * 3600e3;
    const rows = [];
    for (const d of snap.docs) {
      const b = d.data();
      const created = toMs(b.createdAt);
      if (created && created < cutoff) {
        rows.push({ bookingId: d.id, tenantId: b.tenantId || null, createdAt: iso(b.createdAt), stripePaymentIntentId: b.stripePaymentIntentId || null, ageHours: Math.round((Date.now() - created) / 3600e3) });
      }
    }
    return rows.sort((a, b) => b.ageHours - a.ageHours).slice(0, 100);
  });

  out.delinquentTenants = await safe(async () => {
    const snap = await adminDb.collection("tenants").where("subscriptionStatus", "in", ["past_due", "unpaid", "canceled"]).limit(200).get();
    return snap.docs.map((d) => {
      const t = d.data();
      return { id: d.id, businessName: t.businessName || "", status: t.subscriptionStatus || "", email: t.email || null };
    });
  });

  out.generatedAt = new Date().toISOString();
  return Response.json(out);
}

async function safe(fn) {
  try { return { ok: true, items: await fn() }; }
  catch (e) { return { ok: false, error: e?.message || "query failed", items: [] }; }
}
function iso(v) { return v?.toDate?.()?.toISOString?.() ?? (v ? new Date(v).toISOString?.() : null) ?? null; }
function toMs(v) { if (!v) return 0; if (v.toMillis) return v.toMillis(); const d = new Date(v); return isNaN(d) ? 0 : d.getTime(); }
