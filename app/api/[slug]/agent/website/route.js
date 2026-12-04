import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { bookingBelongsToAgent } from "@/lib/bookingContacts";
import { stripTags } from "@/lib/rateLimit";
import { LISTING_STATUSES, PROPERTY_TYPES } from "@/lib/listingFields";

// POST /api/[slug]/agent/website
// Lets an agent edit their own listing's property-website content from the
// portal, so the studio doesn't have to do the admin work. Agents get the SAME
// customization settings a tenant has EXCEPT layout/template and tenant-only
// controls (`published`, MLS syndication, custom domain, brochure photo
// selection). Only a whitelist of marketing/listing fields can be changed, and
// this whitelist — not the client — is authoritative. Updates are written with
// dot-paths so the rest of the propertyWebsite object is preserved.
const STR = (v, n) => stripTags(String(v ?? "")).slice(0, n);

// A safe http(s) URL or empty string; anything else (javascript:, data:, etc.)
// is dropped to "".
function safeUrl(v) {
  const s = stripTags(String(v ?? "")).trim().slice(0, 500);
  if (!s) return "";
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") ? s : "";
  } catch { return ""; }
}

// A #rrggbb / #rgb hex color or empty string.
function safeHex(v) {
  const s = String(v ?? "").trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s : "";
}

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
      mlsNumber:      40,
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

    // Listing-marketing status + property type are clamped to the shared option
    // lists — an empty selection is allowed, but any other value is rejected.
    if ("status" in fields) {
      const s = STR(fields.status, 40);
      if (s && !LISTING_STATUSES.includes(s)) {
        return Response.json({ error: "Invalid listing status." }, { status: 400 });
      }
      update["propertyWebsite.status"] = s;
    }
    if ("type" in fields) {
      const t = STR(fields.type, 40);
      if (t && !PROPERTY_TYPES.includes(t)) {
        return Response.json({ error: "Invalid property type." }, { status: 400 });
      }
      update["propertyWebsite.type"] = t;
    }

    // Media/branding URLs — http(s) only.
    if ("videoUrl" in fields)    update["propertyWebsite.videoUrl"]    = safeUrl(fields.videoUrl);
    if ("agentPhoto" in fields)  update["propertyWebsite.agentPhoto"]  = safeUrl(fields.agentPhoto);
    if ("agentLogoUrl" in fields) update["propertyWebsite.agentLogoUrl"] = safeUrl(fields.agentLogoUrl);

    // Optional color overrides — hex only, "" clears back to studio defaults.
    if ("customPrimary" in fields) update["propertyWebsite.customPrimary"] = safeHex(fields.customPrimary);
    if ("customAccent" in fields)  update["propertyWebsite.customAccent"]  = safeHex(fields.customAccent);

    // Visibility toggles — coerced to real booleans so the client can't inject
    // arbitrary values. `published`, MLS syndication, and custom domain are
    // deliberately NOT here (tenant-only).
    const bools = ["branded", "showAgentBranding", "hidden_price", "hidden_type", "hidden_videoUrl", "hidden_description", "hidden_features"];
    for (const key of bools) {
      if (key in fields) update[`propertyWebsite.${key}`] = fields[key] === true || fields[key] === "true";
    }

    // Features is an array of short bullet strings.
    if ("features" in fields) {
      const feats = Array.isArray(fields.features) ? fields.features : [];
      update["propertyWebsite.features"] = feats
        .map((f) => STR(f, 120))
        .filter(Boolean)
        .slice(0, 20);
    }

    // Co-agents — up to 3, each a small fixed-shape contact object.
    if ("coAgents" in fields) {
      const list = Array.isArray(fields.coAgents) ? fields.coAgents : [];
      update["propertyWebsite.coAgents"] = list
        .map((c) => ({
          name:      STR(c?.name, 120),
          email:     STR(c?.email, 200),
          phone:     STR(c?.phone, 40),
          brokerage: STR(c?.brokerage, 160),
        }))
        .filter((c) => c.name || c.email || c.phone || c.brokerage)
        .slice(0, 3);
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
