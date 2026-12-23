// Shared Cloudflare R2 (S3-compatible) helpers for tenant-scoped object
// inventory and deletion.
//
// A tenant's media lives under three key prefixes (see the upload / preview /
// zip routes that write them):
//   galleries/{tenantId}/...     — original + optimized uploaded media
//   previews/{tenantId}/...      — watermarked locked-gallery previews
//   gallery-zips/{tenantId}/...  — prepared "download everything" archives
//
// scanTenantR2() is READ-ONLY (used by the purge dry-run and storage report).
// deleteTenantR2Objects() is the destructive executor and is only ever called
// from the GATED purge path in lib/tenantLifecycle.js — never on its own.

function s3client() {
  // eslint-disable-next-line global-require
  const { S3Client } = require("@aws-sdk/client-s3");
  return new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
  });
}

// The R2 key prefixes that belong exclusively to one tenant.
export function tenantR2Prefixes(tenantId) {
  return [
    `galleries/${tenantId}/`,
    `previews/${tenantId}/`,
    `gallery-zips/${tenantId}/`,
  ];
}

export function r2Configured() {
  return !!(process.env.R2_ENDPOINT && process.env.R2_ACCESS_KEY_ID && process.env.R2_BUCKET_NAME);
}

// Read-only inventory of every object under a tenant's prefixes. Returns bytes
// and object counts broken out per prefix. Never mutates anything. Throws if R2
// is not configured (so callers can degrade explicitly rather than report 0).
export async function scanTenantR2(tenantId) {
  if (!tenantId) throw new Error("tenantId required");
  if (!r2Configured()) throw new Error("R2 not configured");
  const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
  const s3 = s3client();
  const Bucket = process.env.R2_BUCKET_NAME;

  const byPrefix = {};
  let totalBytes = 0;
  let objectCount = 0;

  for (const Prefix of tenantR2Prefixes(tenantId)) {
    let bytes = 0, count = 0, ContinuationToken;
    do {
      const list = await s3.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken }));
      for (const o of list.Contents || []) {
        bytes += Number(o.Size || 0);
        count += 1;
      }
      ContinuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (ContinuationToken);
    byPrefix[Prefix] = { bytes, count };
    totalBytes += bytes;
    objectCount += count;
  }

  return { totalBytes, objectCount, byPrefix };
}

// DESTRUCTIVE. Delete every object under a tenant's prefixes. Idempotent and
// bounded (batches of 1000 per the S3 DeleteObjects limit). Returns the number
// of objects deleted per prefix. Only called from the gated purge executor.
export async function deleteTenantR2Objects(tenantId) {
  if (!tenantId) throw new Error("tenantId required");
  if (!r2Configured()) throw new Error("R2 not configured");
  const { ListObjectsV2Command, DeleteObjectsCommand } = await import("@aws-sdk/client-s3");
  const s3 = s3client();
  const Bucket = process.env.R2_BUCKET_NAME;

  const byPrefix = {};
  let deleted = 0;

  for (const Prefix of tenantR2Prefixes(tenantId)) {
    let count = 0, ContinuationToken;
    do {
      const list = await s3.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken }));
      const objs = (list.Contents || []).map((o) => ({ Key: o.Key }));
      // Delete in chunks of 1000 (the DeleteObjects hard limit).
      for (let i = 0; i < objs.length; i += 1000) {
        const chunk = objs.slice(i, i + 1000);
        if (chunk.length) {
          await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: chunk } }));
          count += chunk.length;
        }
      }
      ContinuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (ContinuationToken);
    byPrefix[Prefix] = count;
    deleted += count;
  }

  return { deleted, byPrefix };
}
