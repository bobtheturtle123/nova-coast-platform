import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolveQcScope } from "@/lib/qcScope";
import { enrichAuthByEmail } from "@/lib/authEnrich";
import { customerPortalStatus } from "@/lib/agentIdentity";
import { sanitizeEmail } from "@/lib/customerDedupe";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "owner", memberId: decoded.memberId || null, uid: decoded.uid, email: decoded.email };
  } catch { return null; }
}

function serialize(data) {
  const out = { ...data };
  for (const key of Object.keys(out)) {
    if (out[key]?.toDate) out[key] = out[key].toDate().toISOString();
    else if (out[key]?.seconds) out[key] = new Date(out[key].seconds * 1000).toISOString();
  }
  return out;
}

export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  // QC isolation: restricted QCs never see the tenant's customer list.
  const qc = await resolveQcScope(ctx);
  if (qc.restrict) return Response.json({ agents: [] });

  const [snap, bookingsSnap, tenantSnap] = await Promise.all([
    adminDb.collection("tenants").doc(ctx.tenantId)
      .collection("agents").orderBy("totalOrders", "desc").limit(2000).get(),
    adminDb.collection("tenants").doc(ctx.tenantId)
      .collection("bookings").limit(5000).get(),
    adminDb.collection("tenants").doc(ctx.tenantId).get(),
  ]);

  // The tenant's own (owner) email should never appear as one of their customers.
  const ownerEmail = (tenantSnap.data()?.email || "").toLowerCase().trim();

  // Compute COLLECTED revenue per client email from real bookings.
  // We never count money that hasn't been paid, so totalSpent reflects cash only.
  const collectedByEmail = {};
  bookingsSnap.docs.forEach((d) => {
    const b = d.data();
    const email = (b.clientEmail || "").toLowerCase().trim();
    if (!email) return;
    let sum = 0;
    if (b.depositPaid) sum += b.depositAmount    || 0;
    if (b.balancePaid) sum += b.remainingBalance || 0;
    if (b.paidInFull && !b.depositPaid && !b.balancePaid) {
      sum += Math.max(0, (b.totalPrice || 0) - (b.promoDiscount || 0));
    }
    collectedByEmail[email] = (collectedByEmail[email] || 0) + sum;
  });

  const prelim = snap.docs
    .map((d) => {
      const raw = d.data();
      const data = serialize(raw);
      const email = (data.email || "").toLowerCase().trim();
      // Collected revenue for this customer = their primary email PLUS any
      // secondary emails folded in by a merge, so merged history stays visible.
      const secondary = Array.isArray(raw.secondaryEmails) ? raw.secondaryEmails : [];
      const collected = [email, ...secondary.map((e) => String(e || "").toLowerCase().trim())]
        .filter(Boolean)
        .reduce((s, e) => s + (collectedByEmail[e] || 0), 0);
      return { id: d.id, ...data, _email: email, _raw: raw, totalSpent: collected };
    })
    .filter((a) => !ownerEmail || a._email !== ownerEmail);

  // Portal status + last login — scoped STRICTLY to this tenant's own customers.
  // We only look up Firebase Auth for records that are registered portal accounts
  // in THIS tenant (hasAccount === true); contacts/invites are never looked up.
  // The shared auth identity is global, but we surface its state only against the
  // caller's own customer records — no other tenant's data is read here.
  const now = Date.now();
  const registeredEmails = prelim
    .filter((a) => a._raw?.hasAccount === true && a._email)
    .map((a) => a._email);
  const authByEmail = registeredEmails.length ? await enrichAuthByEmail(registeredEmails) : {};

  const agents = prelim.map(({ _email, _raw, ...a }) => {
    const auth = authByEmail[_email] || null;
    const portalStatus = customerPortalStatus(_raw, auth, { now });
    return {
      ...a,
      portalStatus,                                               // contact_only|invited|registered|active|inactive|suspended
      lastLoginAt: auth && auth.lastLoginAtMs ? new Date(auth.lastLoginAtMs).toISOString() : null,
      emailVerified: auth ? auth.emailVerified : null,
    };
  });
  return Response.json({ agents });
}

// Create new customer manually
export async function PUT(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { name, email, phone, company, notes } = await req.json();
  if (!name || !email) return Response.json({ error: "Name and email required" }, { status: 400 });

  // Sanitize the email BEFORE keying so a mailto: prefix (or stray case/space)
  // can never be stored or create a duplicate doc id.
  const cleanEmail = sanitizeEmail(email);
  if (!cleanEmail) return Response.json({ error: "A valid email is required" }, { status: 400 });

  const agentId = Buffer.from(cleanEmail).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
  const ref = adminDb.collection("tenants").doc(ctx.tenantId).collection("agents").doc(agentId);
  const existing = await ref.get();

  if (existing.exists) {
    // Email matches — update the existing record (don't create a duplicate)
    const updates = {};
    if (name)    updates.name    = name;
    if (phone)   updates.phone   = phone;
    if (company) updates.company = company;
    if (notes)   updates.notes   = notes;
    if (Object.keys(updates).length > 0) await ref.update(updates);
    return Response.json({ ok: true, agentId, updated: true });
  }

  await ref.set({
    id: agentId,
    name,
    email: cleanEmail,
    phone: phone || "",
    company: company || "",
    notes: notes || "",
    totalOrders: 0,
    totalSpent: 0,
    firstOrderAt: new Date(),
    lastOrderAt: new Date(),
  });

  return Response.json({ ok: true, agentId });
}

// Lookup by email — used by booking form autocomplete
export async function POST(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { email } = await req.json();
  if (!email) return Response.json({ agent: null });

  const cleanEmail = sanitizeEmail(email);
  if (!cleanEmail) return Response.json({ agent: null });
  const agentId = Buffer.from(cleanEmail).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
  const doc = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("agents").doc(agentId)
    .get();

  return Response.json({ agent: doc.exists ? serialize(doc.data()) : null });
}
