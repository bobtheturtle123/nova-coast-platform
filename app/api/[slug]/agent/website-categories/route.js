import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";

// POST /api/[slug]/agent/website-categories
// Lets an agent choose which of their photo category folders appear on their
// public property website. The hidden set is stored on the GALLERY doc
// (`websiteHiddenCategories`) — the same field the studio's gallery editor
// uses and the property website reads — so hiding a category here instantly
// removes those photos from the live site while leaving them in the client
// download gallery. Values are clamped to the gallery's real category names.
export async function POST(req, { params }) {
  try {
    const { token, bookingId, hiddenCategories } = await req.json();
    if (!token || !bookingId || !Array.isArray(hiddenCategories)) {
      return Response.json({ error: "token, bookingId, and hiddenCategories are required." }, { status: 400 });
    }

    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ error: "Not found." }, { status: 404 });

    const agentsSnap = await adminDb
      .collection("tenants").doc(tenant.id)
      .collection("agents")
      .where("accessToken", "==", token)
      .limit(1)
      .get();
    if (agentsSnap.empty) return Response.json({ error: "Unauthorized." }, { status: 401 });
    const agent = agentsSnap.docs[0].data();

    const bookingRef = adminDb
      .collection("tenants").doc(tenant.id)
      .collection("bookings").doc(bookingId);
    const bookingDoc = await bookingRef.get();
    if (!bookingDoc.exists) return Response.json({ error: "Listing not found." }, { status: 404 });
    const bookingData = bookingDoc.data();
    if (!bookingBelongsToAgent(bookingData, agent.email)) {
      return Response.json({ error: "Unauthorized." }, { status: 403 });
    }
    if (!bookingData.galleryId) {
      return Response.json({ error: "No gallery is attached to this listing yet." }, { status: 400 });
    }

    const galleryRef = adminDb
      .collection("tenants").doc(tenant.id)
      .collection("galleries").doc(bookingData.galleryId);
    const galleryDoc = await galleryRef.get();
    if (!galleryDoc.exists) return Response.json({ error: "Gallery not found." }, { status: 404 });

    // Only real category names can be hidden.
    const validNames = new Set(Object.keys(galleryDoc.data().categories || {}));
    const hidden = [...new Set(hiddenCategories
      .map((c) => String(c ?? "").slice(0, 120))
      .filter((c) => validNames.has(c)))];

    await galleryRef.update({ websiteHiddenCategories: hidden, updatedAt: new Date() });

    return Response.json({ ok: true, hiddenCategories: hidden });
  } catch (err) {
    console.error("[agent/website-categories] error:", err);
    return Response.json({ error: "Failed to update photo categories." }, { status: 500 });
  }
}
