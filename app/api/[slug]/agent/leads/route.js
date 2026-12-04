import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";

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
