import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { adminDb } from "@/lib/firebase-admin";
import { rateLimit } from "@/lib/rateLimit";
import { deviceLabel } from "@/lib/deviceLabel";

export const dynamic = "force-dynamic";

const s3 = new S3Client({
  region:   "auto",
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId:     process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});

// GET /api/gallery/video-download?token=...&key=...&name=...
// Returns a presigned R2 URL with Content-Disposition: attachment so the browser
// triggers a file save rather than opening the video in a new tab.
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  const key   = searchParams.get("key");
  const name  = searchParams.get("name") || "video";

  if (!token || !key) return new Response("Missing params", { status: 400 });

  const rl = await rateLimit(req, `video-dl:${token}`, 60, 3600);
  if (rl.limited) return new Response("Too many download requests. Please try again later.", { status: 429 });

  // Resolve gallery via token index
  const tokenDoc = await adminDb.collection("galleryTokens").doc(token).get();
  if (!tokenDoc.exists) return new Response("Gallery not found", { status: 404 });

  const { tenantId, galleryId } = tokenDoc.data();
  const [galleryDoc, tenantDoc] = await Promise.all([
    adminDb.collection("tenants").doc(tenantId).collection("galleries").doc(galleryId).get(),
    adminDb.collection("tenants").doc(tenantId).get(),
  ]);

  if (!galleryDoc.exists) return new Response("Gallery not found", { status: 404 });

  const gallery = galleryDoc.data();
  if (gallery.accessToken !== token) return new Response("Gallery not found", { status: 404 });
  // `unlocked` is authoritative (full payment or the studio's deliberate Unlock
  // toggle); a remaining balance no longer re-locks an unlocked gallery.
  if (!gallery.unlocked) return new Response("Gallery is locked.", { status: 403 });

  // Verify the requested key belongs to this gallery's media
  const item = (gallery.media || []).find((m) => m.key === key);
  if (!item) {
    return new Response("File not found in this gallery", { status: 404 });
  }

  // If the full-res original was removed for storage management (1-year
  // retention), serve the 1080p web version instead so the download still works.
  const serveKey = item.originalRemoved && item.webVideoKey ? item.webVideoKey : key;

  if (!process.env.R2_BUCKET_NAME) {
    return new Response("Storage not configured", { status: 500 });
  }

  try {
    const command = new GetObjectCommand({
      Bucket:                     process.env.R2_BUCKET_NAME,
      Key:                        serveKey,
      ResponseContentDisposition: `attachment; filename="${encodeURIComponent(name)}"`,
    });

    // Log download activity — respects tenant's viewer tracking preference.
    // Device + IP (not the booking name) so shared-link downloaders are told apart.
    if (tenantDoc.data()?.gallerySettings?.viewerTracking !== false) {
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
      const device = deviceLabel(req.headers.get("user-agent") || null);
      adminDb
        .collection("tenants").doc(tenantId)
        .collection("galleries").doc(galleryId)
        .collection("activityLog")
        .add({
          event:     "download_video",
          fileName:  name,
          timestamp: new Date(),
          ip, device,
        })
        .catch(() => {});
    }

    // 15-minute window — enough for slow connections
    const presignedUrl = await getSignedUrl(s3, command, { expiresIn: 900 });
    return Response.redirect(presignedUrl, 302);
  } catch (err) {
    console.error("[video-download]", err);
    return new Response("Failed to generate download link", { status: 500 });
  }
}
