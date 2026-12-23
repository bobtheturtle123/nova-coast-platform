# Upload & Storage Architecture Audit — Aryeo-Competitive Conformance

**Scope:** Read-only conformance review of the KyoriaOS media pipeline against
Aryeo-competitive targets. **No behavior changed, no media touched, no limits
introduced, no public terms altered.** This is a findings + recommendations
document only.

**Reviewed:**
- `app/api/gallery/upload-url/route.js` — presigned-URL issuance, caps, limits
- `lib/videoTranscode.js` + `app/api/cron/transcode-web-videos/route.js` — 1080p web video
- `app/api/cron/media-retention/route.js` + `lib/retention.js` — originals lifecycle, web-sizing
- `lib/storage.js` — counters, 10 TB cap, cost basis

---

## Target vs. current state

| # | Aryeo-competitive target | Current state | Verdict |
|---|---|---|---|
| 1 | Unlimited files per listing | Hard cap **1000 files/gallery** (`MAX_FILES_PER_GALLERY`) | ⚠️ Gap (soft) |
| 2 | 100 MB per image | **100 MB** image cap (`MAX_IMAGE_BYTES`) | ✅ Meets |
| 3 | 5 GB per video | **5 GB** video cap (`MAX_VIDEO_BYTES`) | ✅ Meets |
| 4 | Auto web + full-res versions | Full-res stored at upload; **web photo only generated at retention (1 yr)**; web video via cron | ⚠️ Partial |
| 5 | Direct-to-R2 multipart for large video | Single presigned `PutObject`, **no multipart** | ❌ Gap |
| 6 | Async transcode not bound by serverless limits | Cron transcode, **inline, `maxDuration=300`, 2 GB skip ceiling** | ❌ Gap |
| 7 | Originals preserved until optimized versions verified | Retention generates web version **before** removing original; large video never auto-removed | ✅ Meets |

---

## Findings

### F1 — 1000-file cap vs. "unlimited" (⚠️ low risk)
`upload-url/route.js` rejects uploads once a gallery holds 1000 media items.
Aryeo markets "unlimited." The cap is defensible (it bounds a single document's
`media[]` array, which Firestore limits to ~1 MiB/doc), but it is a hard "no"
mid-gallery for very large portfolio shoots.

**Recommendation:** Keep a cap for document-size safety but raise visibility:
return a soft-warning header approaching the cap, and consider sharding very
large galleries across sub-collections rather than one `media[]` array. Do not
advertise "unlimited" while the 1000 cap stands.

### F2 — No multipart upload for large video (❌ gap)
Uploads use a single presigned `PutObjectCommand`. A 5 GB video over one PUT is
fragile: any network blip restarts the whole transfer, and some browsers/proxies
struggle past ~2 GB single-request bodies. Aryeo-class reliability expects
**multipart** (chunked, resumable) for large files.

**Recommendation:** Add a multipart path for files above a threshold (e.g.
≥ 200 MB): `CreateMultipartUpload` → per-part presigned URLs → `CompleteMultipartUpload`,
with an abort/cleanup for incomplete uploads. This is additive; the single-PUT
path stays for small files.

### F3 — Inline transcode bound by serverless budget (❌ gap)
`transcode-web-videos` runs ffmpeg **inside** the Vercel function
(`maxDuration=300`, `PER_RUN=3`), and anything over `MAX_INLINE_TRANSCODE_BYTES`
(2 GB) is marked `skipped_large` and never gets a web version. So the largest,
most storage-expensive originals are exactly the ones that can never be reduced.

**Recommendation:** Mirror the ZIP architecture — a dedicated off-Vercel worker
(the `cloudflare/zip-builder` pattern) that pulls the original from R2,
transcodes without a serverless time/disk ceiling, writes the 1080p web version
back, and callbacks to flip `webVideoStatus: ready`. This removes the 2 GB
ceiling and unblocks retention cleanup of large 4K originals.

### F4 — Photo web-version generated late (⚠️ partial)
Full-res originals are stored at upload with **no web derivative created until
the 1-year retention job** (`media-retention` generates a 2048px `-web.jpg` only
when about to remove the original). Galleries display full-res in the meantime —
correct, but heavier egress/compute per view and no fast path if an original is
ever lost before year one.

**Recommendation:** Generate the web-sized (2048px) derivative at or shortly
after upload (async), serving it for gallery browsing and reserving full-res for
explicit download. This cuts view-time bandwidth and de-risks F3-style failures.
Keep originals until the derivative is verified (already the retention contract).

### F5 — Originals-preservation contract is sound (✅ keep)
Both photo (`media-retention`) and video (`retention.js` +
`eligibleVideoOriginals`) paths only remove a full-res original **after** a
web/optimized version exists, and large video is never auto-removed. This
matches target #7 and should be preserved as-is through any F2/F3 changes.

---

## Cost & capacity context (non-blocking)
- Cost basis is a single constant, `R2_STORAGE_USD_PER_GB_MONTH = 0.015`
  (`lib/storage.js`). A separate, clearly-labeled `R2_UPCOMING_USD_PER_GB_MONTH
  = 0.0185` was added for forward projections only — it does **not** affect any
  reported actual cost.
- Proposed (non-enforced) per-plan allowances and paid add-on tiers are defined
  in `lib/storageAddons.js` for revenue/margin modeling. Every tier price covers
  cost at both the current and upcoming rate (enforced by `tests/storageAddons.test.js`).
- Flat 10 TB cap is unchanged and shared by all plans. Nothing in this audit or
  the add-on config enforces a new limit.

## Recommended sequencing (if pursued)
1. **F3** (off-Vercel transcode worker) — unblocks the largest originals; highest leverage.
2. **F2** (multipart upload) — reliability for 5 GB videos.
3. **F4** (eager web photo derivative) — egress/compute savings.
4. **F1** (gallery sharding / cap messaging) — only if portfolio-scale galleries become common.

All four are additive. None requires deleting media, changing public terms, or
lowering any existing limit.
