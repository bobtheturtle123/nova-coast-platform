import { adminDb, adminAuth } from "@/lib/firebase-admin";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member" };
  } catch { return null; }
}

// Photographers don't apply to retainers, but categories do — so the two
// operations have different allowed type sets.
const PHOTOG_TYPES = ["packages", "services", "addons"];
const CATEGORY_TYPES = ["packages", "services", "addons", "retainers"];

function applyMode(current, values, mode) {
  if (mode === "add")    return [...new Set([...current, ...values])];
  if (mode === "remove") return current.filter((v) => !values.includes(v));
  return [...new Set(values)]; // "set" (replace)
}

// POST — bulk edit a field across many products at once.
// Photographers: { type, itemIds?, photographerIds: string[], mode }
// Categories:    { type, itemIds?, categoryKeys: string[], mode, field: "categories" }
// itemIds omitted/empty = every product of that type. mode = "set"|"add"|"remove".
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Insufficient permissions to manage products" }, { status: 403 });
  }

  const { type, itemIds, photographerIds, categoryKeys, mode = "set", field } = await req.json();

  const isCategories = field === "categories" || Array.isArray(categoryKeys);
  const docField = isCategories ? "categories" : "assignedPhotographers";
  const allowed = isCategories ? CATEGORY_TYPES : PHOTOG_TYPES;
  if (!allowed.includes(type)) return Response.json({ error: "Invalid type" }, { status: 400 });

  const rawValues = isCategories ? categoryKeys : photographerIds;
  const values = Array.isArray(rawValues)
    ? [...new Set(rawValues.map((v) => String(v).trim()).filter(Boolean))]
    : [];

  const col = adminDb.collection("tenants").doc(ctx.tenantId).collection(type);
  const snap = await col.get();
  const targetIds = Array.isArray(itemIds) && itemIds.length ? new Set(itemIds.map(String)) : null;

  const batch = adminDb.batch();
  let updated = 0;
  snap.docs.forEach((doc) => {
    if (targetIds && !targetIds.has(doc.id)) return;
    const current = Array.isArray(doc.data()[docField]) ? doc.data()[docField].map(String) : [];
    batch.update(doc.ref, { [docField]: applyMode(current, values, mode) });
    updated += 1;
  });

  await batch.commit();
  return Response.json({ ok: true, updated });
}
