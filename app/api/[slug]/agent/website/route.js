import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";
import { stripTags } from "@/lib/rateLimit";

// POST /api/[slug]/agent/website
// Lets an agent edit their own listing's property-website content from the
// portal, so the studio doesn't have to do the admin work. Only a whitelist of
// marketing/listing fields can be changed — never `published`, the brochure
// photo selection, or anything structural. Updates are written with dot-paths
// so the rest of the propertyWebsite object is preserved.
const STR = (v, n) => stripTags(String(v ?? "")).slice(0, n);

export async function POST(req, { params }) {
  try {
    const { token, bookingId, fields } = await req.json();
    if (!token || !bookingId || !fields || typeof fields !== "object") {
      return Response.json({ error: "token, bookingId, and fields are required." }, { status: 400 });
    }

    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ error: "Not found." }, { status: 404 });

    // Validate agent token
    const agentsSnap = await adminDb
      .collection("tenants").doc(tenant.id)
      .collection("agents")
      .where("accessToken", "==", token)
      .limit(1)
      .get();
    if (agentsSnap.empty) return Response.json({ error: "Unauthorized." }, { status: 401 });
    const agent = agentsSnap.docs[0].data();

    // Verify the booking belongs to this agent
    const bookingRef = adminDb
      .collection("tenants").doc(tenant.id)
      .collection("bookings").doc(bookingId);
    const bookingDoc = await bookingRef.get();
    if (!bookingDoc.exists) return Response.json({ error: "Listing not found." }, { status: 404 });
    const bookingData = bookingDoc.data();
    if (!bookingBelongsToAgent(bookingData, agent.email)) {
      return Response.json({ error: "Unauthorized." }, { status: 403 });
    }
    if (!bookingData.propertyWebsite) {
      return Response.json({ error: "Property website isn't set up for this listing yet." }, { status: 400 });
    }

    // Build a sanitized, whitelisted set of propertyWebsite.* dot-path updates.
    const update = { updatedAt: new Date() };
    const text = {
      customName:     120,  // listing headline / display name
      price:          40,
      status:         40,   // e.g. "For Sale", "Just Listed", "Sold"
      beds:           10,
      baths:          10,
      sqft:           12,
      lotAcres:       20,
      parking:        40,
      description:    6000,
      city:           80,
      state:          40,
      agentName:      120,
      agentPhone:     40,
      agentEmail:     200,
      agentBrokerage: 160,
    };
    for (const [key, max] of Object.entries(text)) {
      if (key in fields) update[`propertyWebsite.${key}`] = STR(fields[key], max);
    }
    // Features is an array of short bullet strings.
    if ("features" in fields) {
      const feats = Array.isArray(fields.features) ? fields.features : [];
      update["propertyWebsite.features"] = feats
        .map((f) => STR(f, 120))
        .filter(Boolean)
        .slice(0, 20);
    }

    if (Object.keys(update).length <= 1) {
      return Response.json({ error: "No editable fields were provided." }, { status: 400 });
    }

    await bookingRef.update(update);

    // Return the saved values (without the dot-path prefix) so the client can
    // sync its local state without a reload.
    const saved = {};
    for (const [k, v] of Object.entries(update)) {
      if (k.startsWith("propertyWebsite.")) saved[k.slice("propertyWebsite.".length)] = v;
    }
    return Response.json({ ok: true, fields: saved });
  } catch (err) {
    console.error("[agent/website] error:", err);
    return Response.json({ error: "Failed to save listing details." }, { status: 500 });
  }
}
