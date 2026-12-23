import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { planMerge, CUSTOMER_MERGE_ENABLED } from "@/lib/customerDedupe";
import { logAdminAction } from "@/lib/auditLog";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "owner", uid: decoded.uid, email: decoded.email };
  } catch { return null; }
}

// Epoch ms from a Firestore timestamp / Date / ISO string, or null.
function toMs(v) {
  if (!v) return null;
  if (typeof v?.toDate === "function") return v.toDate().getTime();
  if (typeof v?.seconds === "number") return v.seconds * 1000;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

// POST /api/dashboard/agents/merge
// Manually merge confirmed duplicate customer records WITHIN the caller's own
// tenant. Owner/admin only. Pass { primaryId, duplicateIds[], dryRun }.
//
//   • dryRun (default true) returns a full preview and writes nothing.
//   • A registered portal account with a different email is returned as
//     `blocked` and never deleted — portal access is never merged/granted.
//   • Bookings, galleries and invoices are keyed by clientEmail, not by the
//     agent doc id, so they are untouched; absorbed addresses survive as
//     secondaryEmails on the survivor.
//   • Every executed merge is written to the admin audit log.
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Only an owner or admin can merge customer records." }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const primaryId = String(body.primaryId || "");
  const duplicateIds = Array.isArray(body.duplicateIds) ? [...new Set(body.duplicateIds.map(String))].filter((id) => id && id !== primaryId) : [];
  const dryRun = body.dryRun !== false; // default to a safe preview

  if (!primaryId || duplicateIds.length === 0) {
    return Response.json({ error: "primaryId and at least one duplicateId are required." }, { status: 400 });
  }

  const agentsCol = adminDb.collection("tenants").doc(ctx.tenantId).collection("agents");
  const [primarySnap, dupSnaps] = await Promise.all([
    agentsCol.doc(primaryId).get(),
    Promise.all(duplicateIds.map((id) => agentsCol.doc(id).get())),
  ]);

  if (!primarySnap.exists) return Response.json({ error: "Primary record not found in this tenant." }, { status: 404 });
  const missing = duplicateIds.filter((id, i) => !dupSnaps[i].exists);
  if (missing.length) return Response.json({ error: `Record(s) not found in this tenant: ${missing.join(", ")}` }, { status: 404 });

  const primary = { id: primarySnap.id, ...primarySnap.data() };
  const duplicates = dupSnaps.map((s) => ({ id: s.id, ...s.data() }));

  const plan = planMerge(primary, duplicates);

  // Earliest firstOrderAt / latest lastOrderAt across the survivor + absorbed.
  const absorbed = duplicates.filter((d) => plan.mergeableIds.includes(d.id));
  const firstMs = [primary, ...absorbed].map((d) => toMs(d.firstOrderAt)).filter((m) => m != null);
  const lastMs = [primary, ...absorbed].map((d) => toMs(d.lastOrderAt)).filter((m) => m != null);
  const firstOrderMs = firstMs.length ? Math.min(...firstMs) : null;
  const lastOrderMs = lastMs.length ? Math.max(...lastMs) : null;

  // Which customer-team groups would lose a duplicate id (folded onto primary)?
  const teamsSnap = await adminDb.collection("tenants").doc(ctx.tenantId).collection("customerTeams").get();
  const dupSet = new Set(plan.mergeableIds);
  const teamUpdates = [];
  for (const t of teamsSnap.docs) {
    const members = Array.isArray(t.data()?.members) ? t.data().members : [];
    if (!members.some((m) => dupSet.has(m))) continue;
    const next = [...new Set(members.map((m) => (dupSet.has(m) ? primaryId : m)))];
    teamUpdates.push({ id: t.id, name: t.data()?.name || null, before: members, after: next });
  }

  const preview = {
    primaryId,
    survivor: {
      ...plan.merged,
      firstOrderAt: firstOrderMs ? new Date(firstOrderMs).toISOString() : null,
      lastOrderAt: lastOrderMs ? new Date(lastOrderMs).toISOString() : null,
    },
    willDeleteIds: plan.mergeableIds,
    secondaryEmails: plan.secondaryEmails,
    blocked: plan.blocked,
    teamUpdates: teamUpdates.map((t) => ({ id: t.id, name: t.name })),
    note:
      "Bookings, galleries and invoices are keyed by email and are NOT modified. " +
      "Absorbed email addresses are preserved as secondary emails on the survivor. " +
      "Registered portal accounts with a different email are never merged.",
  };

  if (dryRun) return Response.json({ ok: true, dryRun: true, mergeEnabled: CUSTOMER_MERGE_ENABLED, preview });

  // Destructive merging is disabled until historical relationships are verified
  // to be fully preservable/restorable. Detection + preview stay available; no
  // customer record is ever modified, archived or deleted while this is off.
  if (!CUSTOMER_MERGE_ENABLED) {
    return Response.json({
      ok: false,
      disabled: true,
      error: "Customer merging is disabled. Duplicate detection is informational only until historical relationships (galleries, bookings, invoices, payment history, download links, portal permissions) are verified preservable.",
      preview,
    }, { status: 403 });
  }

  if (plan.mergeableIds.length === 0) {
    return Response.json({ ok: false, error: "Nothing to merge — all selected records are blocked.", preview }, { status: 400 });
  }

  // Execute atomically: update survivor, rewrite team memberships, delete the
  // absorbed customer records. (Auth identities, bookings, galleries, invoices
  // are never touched.)
  const batch = adminDb.batch();
  const survivorFields = { ...plan.merged };
  if (firstOrderMs) survivorFields.firstOrderAt = new Date(firstOrderMs);
  if (lastOrderMs) survivorFields.lastOrderAt = new Date(lastOrderMs);
  survivorFields.mergedAt = FieldValue.serverTimestamp();
  survivorFields.mergedFromCount = FieldValue.increment(plan.mergeableIds.length);
  batch.set(agentsCol.doc(primaryId), survivorFields, { merge: true });

  for (const t of teamUpdates) batch.update(adminDb.collection("tenants").doc(ctx.tenantId).collection("customerTeams").doc(t.id), { members: t.after });
  for (const id of plan.mergeableIds) batch.delete(agentsCol.doc(id));

  await batch.commit();

  const audit = await logAdminAction({
    action: "customer.merge",
    actor: { email: ctx.email, uid: ctx.uid },
    target: { tenantId: ctx.tenantId, primaryId },
    details: {
      mergedIds: plan.mergeableIds,
      blocked: plan.blocked,
      secondaryEmails: plan.secondaryEmails,
      teamsUpdated: teamUpdates.map((t) => t.id),
      survivorEmail: plan.merged.email,
      role: ctx.role,
    },
    req,
  });

  return Response.json({
    ok: true,
    dryRun: false,
    merged: plan.mergeableIds.length,
    blocked: plan.blocked,
    primaryId,
    secondaryEmails: plan.secondaryEmails,
    auditLogged: audit.ok,
  });
}
