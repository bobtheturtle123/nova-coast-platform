import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { galleryDeliveryStatus, prepareGalleryPackage, enqueueZipBuild } from "@/lib/zipJobs";
import { maybeKickWebPhotoGeneration } from "@/lib/webPhotoKick";
import { sanitizeAdditionalClients } from "@/lib/bookingContacts";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId };
  } catch { return null; }
}

export async function GET(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const [doc, tenantDoc] = await Promise.all([
    adminDb.collection("tenants").doc(ctx.tenantId).collection("galleries").doc(params.id).get(),
    adminDb.collection("tenants").doc(ctx.tenantId).get(),
  ]);

  if (!doc.exists) return Response.json({ error: "Not found" }, { status: 404 });
  const gallery = doc.data();
  const autoRename = tenantDoc.data()?.gallerySettings?.autoRenameDownloads === true;

  // Every agent on the listing (primary client + co-listing agents), so the
  // delivery composer can pre-fill "To" with all of them and autocomplete the
  // customer while typing. Agents live on the booking, not the gallery.
  let agents = [];
  if (gallery.bookingId) {
    try {
      const bookingDoc = await adminDb
        .collection("tenants").doc(ctx.tenantId)
        .collection("bookings").doc(gallery.bookingId)
        .get();
      if (bookingDoc.exists) {
        const booking = bookingDoc.data();
        const seen = new Set();
        const rows = [
          { name: String(booking.clientName || "").trim(), email: String(booking.clientEmail || "").toLowerCase().trim() },
          ...sanitizeAdditionalClients(booking.additionalClients),
        ];
        for (const r of rows) {
          if (!r.email || seen.has(r.email)) continue;
          seen.add(r.email);
          agents.push({ name: r.name || "", email: r.email });
        }
      }
    } catch { /* non-fatal — composer still works with the gallery's own client email */ }
  }
  // Fallback for legacy galleries with no booking link: use the gallery's own client.
  if (agents.length === 0 && gallery.clientEmail) {
    agents.push({ name: String(gallery.clientName || "").trim(), email: String(gallery.clientEmail).toLowerCase().trim() });
  }

  // Single "ready to deliver?" answer (Web Ready photos done + package ZIP built).
  return Response.json({
    gallery: { id: doc.id, ...gallery },
    agents,
    deliveryStatus: galleryDeliveryStatus(gallery, autoRename),
  });
}

export async function PATCH(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const allowed = ["unlocked", "media", "categories", "categoryOrder", "coverKey", "websiteHiddenCategories", "matterportUrl", "matterportHidden", "videoUrl", "videoUrlHidden", "virtualLinks", "mlsUrl", "floorPlans", "attachedFiles", "authorizedEmails", "agentCanShare"];
  const update = {};
  for (const k of allowed) {
    if (body[k] !== undefined) update[k] = body[k];
  }

  const ref = adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("galleries").doc(params.id);
  await ref.update(update);

  if (update.unlocked === true) {
    // Unlocking a gallery for download is a deliberate "make this deliverable"
    // action — do the full prep (Web Ready generation + queued ZIP build) so the
    // package is waiting by the time the agent opens it.
    await prepareGalleryPackage(ctx.tenantId, params.id);
  } else if (update.media !== undefined) {
    // A media edit (new uploads, reorder, hide) changed the set — start any
    // missing Web Ready/MLS generation right away. The ZIP build is deliberately
    // NOT enqueued here: it's kicked automatically the instant the last Web Ready
    // version lands (so a big upload builds ONE package at the end), or on the
    // next deliberate deliver/unlock — never once per edit. Read fresh since the
    // set just changed.
    await maybeKickWebPhotoGeneration(ctx.tenantId, params.id, null);
  }

  // Return the fresh delivery status so the dashboard can reconcile its "Ready to
  // deliver" badge immediately after an edit instead of waiting for the next poll.
  const snap = await ref.get();
  const tenantDoc = await adminDb.collection("tenants").doc(ctx.tenantId).get();
  const autoRename = tenantDoc.data()?.gallerySettings?.autoRenameDownloads === true;
  const fresh = snap.data() || {};

  // If a gallery that's ALREADY delivered/unlocked gets edited (photos, categories,
  // order, floor plans, links…), those change fileSetHash — the built package goes
  // stale and the badge would sit on "Preparing delivery…" until the once-a-day
  // reconcile cron happens to reach it. Re-queue a build now so it self-heals
  // immediately. Skipped for the unlock action (prepareGalleryPackage already ran)
  // and during pre-delivery uploads (delivered/unlocked both false), preserving the
  // "don't build once per edit while uploading" behavior. enqueueZipBuild is
  // hash-deduped + web-gated, so this never double-builds or builds prematurely.
  const PACKAGE_FIELDS = ["media", "categories", "categoryOrder", "floorPlans", "attachedFiles", "virtualLinks", "matterportUrl", "matterportHidden", "videoUrl", "videoUrlHidden", "mlsUrl"];
  const affectsPackage = PACKAGE_FIELDS.some((k) => update[k] !== undefined);
  if (affectsPackage && update.unlocked !== true && (fresh.delivered === true || fresh.unlocked === true)) {
    await enqueueZipBuild(ctx.tenantId, params.id, fresh, autoRename).catch(() => {});
  }

  return Response.json({
    ok: true,
    deliveryStatus: galleryDeliveryStatus(snap.data() || {}, autoRename),
  });
}
