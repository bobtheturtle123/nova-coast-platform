import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

async function getTenantId(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  const decoded = await adminAuth.verifyIdToken(auth);
  return decoded.tenantId || null;
}

// GET — list promo codes
export async function GET(req) {
  try {
    const tenantId = await getTenantId(req);
    if (!tenantId) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const snap = await adminDb
      .collection("tenants").doc(tenantId)
      .collection("promoCodes")
      .orderBy("createdAt", "desc")
      .get();

    const codes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return Response.json({ codes });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}

// POST — create promo code
export async function POST(req) {
  try {
    const tenantId = await getTenantId(req);
    if (!tenantId) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const { code, type, value, usageLimit = 0, minOrder = 0, active = true, expiresAt = null, description = "", firstTimeOnly = false, returningOnly = false, productType = null, productId = null, productName = "" } = body;
    if (firstTimeOnly && returningOnly) {
      return Response.json({ error: "A code can be first-time only or existing-clients only, not both" }, { status: 400 });
    }

    if (!code?.trim())         return Response.json({ error: "Code is required" }, { status: 400 });
    if (!["flat", "percent"].includes(type)) return Response.json({ error: "Type must be flat or percent" }, { status: 400 });
    if (!value || Number(value) <= 0) return Response.json({ error: "Value must be > 0" }, { status: 400 });
    if (type === "percent" && Number(value) > 100) return Response.json({ error: "Percent cannot exceed 100" }, { status: 400 });

    // Optional product restriction — a code can be limited to one package,
    // service, or add-on. Both fields must be present together to take effect.
    const PT = ["package", "service", "addon"];
    const scopedType = productType && PT.includes(productType) ? productType : null;
    const scopedId   = scopedType && productId ? String(productId) : null;
    if (scopedType && !scopedId) {
      return Response.json({ error: "Choose which product this code applies to" }, { status: 400 });
    }

    const normalized = code.trim().toUpperCase();

    // Check for duplicates
    const existing = await adminDb
      .collection("tenants").doc(tenantId)
      .collection("promoCodes")
      .where("code", "==", normalized)
      .limit(1)
      .get();
    if (!existing.empty) return Response.json({ error: "Code already exists" }, { status: 409 });

    const ref = await adminDb
      .collection("tenants").doc(tenantId)
      .collection("promoCodes")
      .add({
        code:          normalized,
        type,
        value:         Number(value),
        usageLimit:    Number(usageLimit) || 0,
        minOrder:      Number(minOrder) || 0,
        usageCount:    0,
        active,
        description:   description.trim(),
        expiresAt:     expiresAt || null,
        firstTimeOnly: !!firstTimeOnly,
        returningOnly: !!returningOnly,
        productType:   scopedType,
        productId:     scopedId,
        productName:   scopedId ? String(productName || "").slice(0, 120) : "",
        createdAt:     FieldValue.serverTimestamp(),
      });

    return Response.json({ id: ref.id });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
