import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";

// GET /api/[slug]/agent/leads?token=xxx
// Lightweight unread/total lead counts for this agent, used by the portal
// sidebar badge. Mirrors the hub's authoritative leads query: inquiries whose
// bookingId is one of this agent's listings (chunked by 30 for Firestore `in`).
export async function GET(req, { params }) {
  try {
    const token = new URL(req.url).searchParams.get("token");
    if (!token) return Response.json({ error: "token required." }, { status: 400 });

    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ error: "Not found." }, { status: 404 });

    const tenantRef = adminDb.collection("tenants").doc(tenant.id);
    const agentsSnap = await tenantRef
      .collection("agents")
      .where("accessToken", "==", token)
      .limit(1)
      .get();
    if (agentsSnap.empty) return Response.json({ error: "Unauthorized." }, { status: 401 });
    const agent = agentsSnap.docs[0].data();

    // This agent's bookings (primary email + denormalized clientEmails array).
    const bookingsRef = tenantRef.collection("bookings");
    const emailVariants = [...new Set([agent.email, agent.email?.toLowerCase()])].filter(Boolean);
    const [primarySnap, additionalSnap] = await Promise.all([
      emailVariants.length ? bookingsRef.where("clientEmail", "in", emailVariants).get() : Promise.resolve({ docs: [] }),
      agent.email
        ? bookingsRef.where("clientEmails", "array-contains", agent.email.toLowerCase()).get()
        : Promise.resolve({ docs: [] }),
    ]);
    const idSet = new Set([...primarySnap.docs, ...additionalSnap.docs].map((d) => d.id));
    const bookingIds = [...idSet];
    if (bookingIds.length === 0) return Response.json({ unread: 0, total: 0 });

    const chunks = [];
    for (let i = 0; i < bookingIds.length; i += 30) chunks.push(bookingIds.slice(i, i + 30));
    const snaps = await Promise.all(
      chunks.map((ids) => tenantRef.collection("propertyInquiries").where("bookingId", "in", ids).get())
    );
    let total = 0, unread = 0;
    for (const s of snaps) for (const d of s.docs) { total++; if (!d.data().read) unread++; }
    return Response.json({ unread, total });
  } catch (err) {
    console.error("[agent/leads GET] error:", err);
    return Response.json({ error: "Failed to load leads." }, { status: 500 });
  }
}

// POST /api/[slug]/agent/leads
// Agent-authenticated lead actions. Body: { token, inquiryId, action }
//   action: "read" | "unread" — toggles the inquiry's read flag.
// The agent may only touch inquiries that came from one of THEIR listings
// (verified via bookingBelongsToAgent on the inquiry's bookingId).
export async function POST(req, { params }) {
  try {
    const { token, inquiryId, action = "read" } = await req.json();
    if (!token || !inquiryId) {
      return Response.json({ error: "token and inquiryId are required." }, { status: 400 });
    }

    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ error: "Not found." }, { status: 404 });

    const tenantRef = adminDb.collection("tenants").doc(tenant.id);

    // Validate agent token
    const agentsSnap = await tenantRef
      .collection("agents")
      .where("accessToken", "==", token)
      .limit(1)
      .get();
    if (agentsSnap.empty) return Response.json({ error: "Unauthorized." }, { status: 401 });
    const agent = agentsSnap.docs[0].data();

    // Load the inquiry
    const inqRef = tenantRef.collection("propertyInquiries").doc(String(inquiryId));
    const inqDoc = await inqRef.get();
    if (!inqDoc.exists) return Response.json({ error: "Lead not found." }, { status: 404 });
    const inq = inqDoc.data();

    // Verify the lead's listing belongs to this agent
    if (!inq.bookingId) return Response.json({ error: "Forbidden." }, { status: 403 });
    const bookingDoc = await tenantRef.collection("bookings").doc(String(inq.bookingId)).get();
    if (!bookingDoc.exists || !bookingBelongsToAgent(bookingDoc.data(), agent.email)) {
      return Response.json({ error: "Forbidden." }, { status: 403 });
    }

    await inqRef.update({ read: action !== "unread" });
    return Response.json({ ok: true, read: action !== "unread" });
  } catch (err) {
    console.error("[agent/leads] error:", err);
    return Response.json({ error: "Failed to update lead." }, { status: 500 });
  }
}
