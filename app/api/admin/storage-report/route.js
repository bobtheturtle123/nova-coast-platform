import { adminDb } from "@/lib/firebase-admin";
import { requireAdmin } from "@/lib/superadmin";
import { CAPS } from "@/lib/adminRoles";
import {
  STORAGE_LIMIT_BYTES, WARN_80, WARN_90, GB, fmtBytes,
  monthlyStorageCostUsd, warnLevel, ACTION_THRESHOLDS, R2_STORAGE_USD_PER_GB_MONTH,
} from "@/lib/storage";
import {
  eligibleOriginals, eligibleVideoOriginals, isVideo, isPhoto, isWebSized,
  isPastRetention, deliveredAtMs,
} from "@/lib/retention";
import { MAX_INLINE_TRANSCODE_BYTES } from "@/lib/videoTranscode";
import { PLANS } from "@/lib/plans";
import { scanTenantR2, tenantR2Prefixes, r2Configured } from "@/lib/r2";
import { R2_UPCOMING_USD_PER_GB_MONTH } from "@/lib/storage";
import { allAddonMargins, PROPOSED_PLAN_ALLOWANCE_BYTES, STORAGE_ADDON_TIERS } from "@/lib/storageAddons";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Superadmin storage + cost + cleanup report. This route is the single data
// source for the /admin/storage page. It is protected by isSuperAdminVerified (role
// claim + UID allowlist) — no tenant admin/manager/photographer/client can read
// it. All money is derived from R2_STORAGE_USD_PER_GB_MONTH in lib/storage.js.

const planPriceFor = (plan) => {
  const p = PLANS[plan];
  return p && typeof p.monthlyPrice === "number" ? p.monthlyPrice : null;
};
const planNameFor = (plan) => PLANS[plan]?.name || (plan ? String(plan) : "—");

// ── Growth projection assumptions ───────────────────────────────────────────
// Default subscriber plan mix used to estimate blended MRR + storage.
const PLAN_MIX = { solo: 0.40, studio: 0.35, pro: 0.20, scale: 0.05 };

// Per-listing media footprint (GB) that ultimately stays in R2. "original" is
// the full-res file held for the 1-year window; "web" is the optimized image /
// 1080p version kept long-term.
const PER_LISTING_GB = {
  light:      { original: 0.8, web: 0.17 }, // typical real estate shoot, modest video
  heavy:      { original: 8.0, web: 0.26 }, // 4K / drone, video-heavy listings
  photoHeavy: { original: 2.2, web: 0.30 }, // many high-res stills, little/no video
  videoHeavy: { original: 12.0, web: 0.35 }, // multiple 4K walkthroughs per listing
  luxury:     { original: 18.0, web: 0.45 }, // drone + 4K video + large photo sets
};

// Listing-cap utilization per scenario.
const UTIL = { typical: 0.5, heavy: 1.0, photoHeavy: 0.75, videoHeavy: 0.75, luxury: 1.0 };

// Which media profile each named scenario draws from.
const SCENARIO_PROFILE = {
  typical: "light", heavy: "heavy",
  photoHeavy: "photoHeavy", videoHeavy: "videoHeavy", luxury: "luxury",
};

// Storage % of revenue → health verdict.
function marginVerdict(ratio) {
  if (ratio < 0.15) return { key: "healthy",    label: "This is healthy." };
  if (ratio < 0.30) return { key: "monitor",    label: "This needs monitoring." };
  return { key: "addon", label: "This may require storage add-ons." };
}

// Estimated steady-state GB held by one subscriber on `plan` under `scenario`.
// Originals roll off after ~1 year (so ≈ one year's worth held); web versions
// accumulate, modeled here at ~2 years of retention for a mature account.
// `profiles`/`utils` default to the assumed model but can be overridden with
// MEASURED per-listing sizes (see buildProjections' `measured` option).
function perSubscriberGB(plan, scenario, profiles = PER_LISTING_GB, utils = UTIL) {
  const cap = PLANS[plan]?.activeListings || 0;
  const listings = cap * (utils[scenario] ?? utils.typical ?? UTIL.typical);
  const profile = profiles[SCENARIO_PROFILE[scenario] || scenario] || profiles.light || PER_LISTING_GB.light;
  return listings * (profile.original + profile.web * 2);
}

// `measured`, when supplied, is { original, web, util, galleries, source } derived
// from a real tenant's galleries (Part 8). It adds a clearly-labeled "measured"
// scenario so the simulator can use real per-listing sizes instead of assumptions.
function buildProjections(perGbRate, measured = null) {
  const counts = [10, 25, 50, 100, 250, 500, 1000];
  const blendedMrr = Object.entries(PLAN_MIX)
    .reduce((s, [plan, w]) => s + w * (PLANS[plan]?.monthlyPrice || 0), 0);

  // Merge any measured profile/util into the lookup used by perSubscriberGB.
  const profiles = measured
    ? { ...PER_LISTING_GB, measured: { original: measured.original, web: measured.web } }
    : PER_LISTING_GB;
  const utils = measured ? { ...UTIL, measured: measured.util ?? UTIL.typical } : UTIL;

  const scenario = (name) => {
    const gbPerSub = Object.entries(PLAN_MIX)
      .reduce((s, [plan, w]) => s + w * perSubscriberGB(plan, name, profiles, utils), 0);
    const costPerSub = gbPerSub * perGbRate;
    const ratio = blendedMrr > 0 ? costPerSub / blendedMrr : 0;
    const verdict = marginVerdict(ratio);
    return {
      name,
      gbPerSub: +gbPerSub.toFixed(1),
      costPerSub: +costPerSub.toFixed(2),
      ratioPct: +(ratio * 100).toFixed(1),
      grossMarginPct: +((1 - ratio) * 100).toFixed(1),
      verdict: verdict.key, verdictLabel: verdict.label,
      rows: counts.map((n) => ({
        subscribers: n,
        mrr: +(n * blendedMrr).toFixed(0),
        storageCost: +(n * costPerSub).toFixed(2),
        costPerSub: +costPerSub.toFixed(2),
        ratioPct: +(ratio * 100).toFixed(1),
        grossMarginPct: +((1 - ratio) * 100).toFixed(1),
      })),
    };
  };

  return {
    assumptions: {
      planMix: PLAN_MIX,
      planPrices: Object.fromEntries(Object.keys(PLAN_MIX).map((p) => [p, PLANS[p]?.monthlyPrice ?? null])),
      planCaps:   Object.fromEntries(Object.keys(PLAN_MIX).map((p) => [p, PLANS[p]?.activeListings ?? null])),
      perGbMonthUsd: perGbRate,
      blendedMrrPerSub: +blendedMrr.toFixed(2),
      typical:    { utilization: UTIL.typical,    perListingGB: PER_LISTING_GB.light,
        note: "≈50% of listing limits, mostly light listings." },
      heavy:      { utilization: UTIL.heavy,      perListingGB: PER_LISTING_GB.heavy,
        note: "Near listing limits, video-heavy listings." },
      photoHeavy: { utilization: UTIL.photoHeavy, perListingGB: PER_LISTING_GB.photoHeavy,
        note: "High-res photo-led listings, little or no video." },
      videoHeavy: { utilization: UTIL.videoHeavy, perListingGB: PER_LISTING_GB.videoHeavy,
        note: "Multiple 4K walkthroughs per listing." },
      luxury:     { utilization: UTIL.luxury,     perListingGB: PER_LISTING_GB.luxury,
        note: "Drone + 4K video + large photo sets near listing limits." },
    },
    typical:    scenario("typical"),
    heavy:      scenario("heavy"),
    photoHeavy: scenario("photoHeavy"),
    videoHeavy: scenario("videoHeavy"),
    luxury:     scenario("luxury"),
    // Only present when real per-gallery sizes were measured (Part 8).
    ...(measured ? {
      measured: {
        ...scenario("measured"),
        measuredFrom: {
          source: measured.source || "measured",
          galleries: measured.galleries ?? null,
          perListingGB: { original: +measured.original.toFixed(3), web: +measured.web.toFixed(3) },
          utilization: measured.util ?? UTIL.typical,
          note: "Per-listing original/web GB measured from real populated galleries, not assumed.",
        },
      },
    } : {}),
  };
}

// Recommended action for a single account.
function recommendAction({ pct, costRatio, oversizedBytes, usedBytes }) {
  const T = ACTION_THRESHOLDS;
  const oversizedDriving =
    oversizedBytes >= 100 * GB || (usedBytes > 0 && oversizedBytes / usedBytes >= 0.25);

  if (pct >= T.requireAddonPct || (costRatio != null && costRatio >= T.requireAddonCostRatio)) {
    return "require_addon";
  }
  if (pct >= T.contactPct || oversizedDriving) return "contact";
  if (pct >= T.watchPct || (costRatio != null && costRatio >= T.watchCostRatio)) return "watch";
  return "normal";
}

// Per-gallery storage measurement target (Part 8). Defaults to Nova Coast Media
// (the only production tenant); overridable with ?galleryMetrics=<tenantId>.
const MEASURE_TENANT_DEFAULT = "JGCgGm6SBcf40Y5oIKUg";

// Median / average / max over an array of per-gallery byte totals.
function galleryByteStats(bytesList) {
  const arr = bytesList.filter((n) => n > 0).sort((a, b) => a - b);
  const count = arr.length;
  if (!count) return { count: 0, medianBytes: 0, avgBytes: 0, maxBytes: 0, totalBytes: 0 };
  const total = arr.reduce((s, n) => s + n, 0);
  const mid = Math.floor(count / 2);
  const median = count % 2 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) / 2);
  return {
    count,
    medianBytes: median,
    avgBytes: Math.round(total / count),
    maxBytes: arr[count - 1],
    totalBytes: total,
  };
}

export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.STORAGE_VIEW);
  if (!gate.ok) return gate.response;

  const now = Date.now();
  const measureTenantId = new URL(req.url).searchParams.get("galleryMetrics") || MEASURE_TENANT_DEFAULT;

  // Per-populated-gallery measurement for the target tenant (Part 8).
  const measuredGalleryBytes = [];      // total bytes per populated gallery
  const measuredByType = {
    photoOriginal: 0, webImage: 0, videoOriginal: 0, webVideo: 0,
    floorPlan: 0, document: 0, other: 0,
  };
  let measuredTenantName = null;

  // Prepared-ZIP usage, grouped per tenant, plus platform-level stats.
  const zipByTenant = {};
  let preparedZipBytes = 0, preparedReady = 0, preparedExpiredEligible = 0;
  const failedJobs = [];
  try {
    const zipSnap = await adminDb.collection("preparedZips").get();
    for (const z of zipSnap.docs) {
      const d = z.data();
      if (d.status === "ready") {
        preparedReady++;
        preparedZipBytes += Number(d.sizeBytes) || 0;
        if (d.tenantId) zipByTenant[d.tenantId] = (zipByTenant[d.tenantId] || 0) + (Number(d.sizeBytes) || 0);
      }
      if (d.status === "failed") failedJobs.push({ jobId: z.id, galleryId: d.galleryId, error: d.error, createdAt: d.createdAt });
      const exp = d.expiresAt && new Date(d.expiresAt).getTime() < now;
      if (exp && d.status !== "expired") preparedExpiredEligible++;
    }
  } catch { /* collection may not exist yet */ }

  const tenantsSnap = await adminDb.collection("tenants").get();

  const tenants = [];
  const oversizedVideos = [];
  const largestFiles = [];

  // Platform accumulators.
  const platformByType = {
    photoOriginal: 0, webImage: 0, videoOriginal: 0, webVideo: 0,
    floorPlan: 0, document: 0, preparedZip: preparedZipBytes, other: 0,
  };
  let platformBytes = 0, platformEligibleBytes = 0, platformEligiblePhotos = 0, platformEligibleVideos = 0;
  let platformEligiblePhotoBytes = 0, platformEligibleVideoBytes = 0;

  for (const tDoc of tenantsSnap.docs) {
    const t = tDoc.data();
    const tenantId = tDoc.id;
    const plan = t.subscriptionPlan || null;
    const planPrice = planPriceFor(plan);

    // Per-tenant type breakdown derived from actual files (more granular than
    // the running counters, which don't separate originals from web versions).
    const byType = {
      photoOriginal: 0, webImage: 0, videoOriginal: 0, webVideo: 0,
      floorPlan: 0, document: 0, preparedZip: zipByTenant[tenantId] || 0, other: 0,
    };
    let eligiblePhotoBytes = 0, eligibleVideoBytes = 0, eligiblePhotos = 0, eligibleVideos = 0;
    let oversizedBytes = 0; // skipped_large / preserved video originals

    const measuringThisTenant = tenantId === measureTenantId;
    const sumMediaTypes = () => byType.photoOriginal + byType.webImage + byType.videoOriginal +
      byType.webVideo + byType.floorPlan + byType.document;

    const galSnap = await adminDb.collection("tenants").doc(tenantId).collection("galleries").get();
    for (const g of galSnap.docs) {
      const gallery = g.data();
      const galleryName = gallery.title || gallery.bookingAddress || gallery.address || g.id;
      // Snapshot media-byte tally before this gallery so we can attribute its
      // own footprint (target tenant only — Part 8 per-gallery measurement).
      const galleryBefore = measuringThisTenant ? sumMediaTypes() : 0;

      // Cleanup eligibility (past 1-year retention).
      const { items: pItems, bytes: pBytes } = eligibleOriginals(gallery, now);
      const { items: vItems, bytes: vBytes } = eligibleVideoOriginals(gallery, now);
      eligiblePhotos += pItems.length; eligiblePhotoBytes += pBytes;
      eligibleVideos += vItems.length; eligibleVideoBytes += vBytes;

      const past = isPastRetention(gallery, now);

      for (const m of (gallery.media || [])) {
        const size = Number(m.size) || 0;
        if (isVideo(m)) {
          if (m.originalRemoved) {
            byType.webVideo += Number(m.webVideoBytes) || 0;
          } else {
            byType.videoOriginal += size;
            if (m.webVideoBytes) byType.webVideo += Number(m.webVideoBytes) || 0;
          }
          // Oversized / preserved video detection.
          const tooBig = size > MAX_INLINE_TRANSCODE_BYTES;
          const noWeb  = !m.webVideoKey || m.webVideoStatus !== "ready";
          if ((m.webVideoStatus === "skipped_large" || (tooBig && noWeb)) && !m.originalRemoved) {
            oversizedBytes += size;
            const blocking = past && noWeb; // past retention but can't remove (no web version)
            oversizedVideos.push({
              tenantId, tenantName: t.businessName || t.name || tenantId,
              galleryId: g.id, galleryName,
              fileName: m.fileName || m.key?.split("/").pop() || "video",
              sizeBytes: size, size: fmtBytes(size),
              deliveredAt: deliveredAtMs(gallery),
              reason: m.webVideoError ? `Transcode failed: ${m.webVideoError}` : "Too large to transcode in serverless",
              hasWebVersion: !!(m.webVideoKey && m.webVideoStatus === "ready"),
              blockingCleanup: blocking,
              recommendedAction: blocking ? "external_processing" : "leave_preserved",
            });
          }
        } else if (isPhoto(m)) {
          if (m.originalRemoved || isWebSized(m)) byType.webImage += size;
          else byType.photoOriginal += size;
        } else {
          byType.document += size;
        }
        if (size > 0) largestFiles.push({
          tenantId, tenantName: t.businessName || t.name || tenantId, galleryId: g.id,
          fileName: m.fileName || m.key, fileType: m.fileType || "", sizeBytes: size,
        });
      }

      for (const fp of (gallery.floorPlans || []))    byType.floorPlan += Number(fp.size) || 0;
      for (const f  of (gallery.attachedFiles || [])) byType.document  += Number(f.size)  || 0;

      if (measuringThisTenant) {
        const galleryBytes = sumMediaTypes() - galleryBefore;
        if (galleryBytes > 0) measuredGalleryBytes.push(galleryBytes);
      }
    }
    if (measuringThisTenant) {
      measuredTenantName = t.businessName || t.name || tenantId;
      measuredByType.photoOriginal = byType.photoOriginal;
      measuredByType.webImage = byType.webImage;
      measuredByType.videoOriginal = byType.videoOriginal;
      measuredByType.webVideo = byType.webVideo;
      measuredByType.floorPlan = byType.floorPlan;
      measuredByType.document = byType.document;
    }

    // Authoritative total = running counter, reconciled against the file scan.
    const counterTotal = Math.max(0, t.storage?.totalBytes || 0);
    const scannedTotal = byType.photoOriginal + byType.webImage + byType.videoOriginal +
      byType.webVideo + byType.floorPlan + byType.document + byType.preparedZip;
    const usedBytes = Math.max(counterTotal, scannedTotal);
    const otherBytes = Math.max(0, usedBytes - scannedTotal); // reconcile untracked bytes
    byType.other = otherBytes;
    // Bytes the gallery-media scan could attribute to R2's galleries/ prefix
    // (everything except prepared ZIPs, which live under gallery-zips/).
    const scannedMediaBytes = scannedTotal - byType.preparedZip;

    const eligibleBytes = eligiblePhotoBytes + eligibleVideoBytes;
    const afterCleanupBytes = Math.max(0, usedBytes - eligibleBytes);

    const costNow   = monthlyStorageCostUsd(usedBytes);
    const costAfter = monthlyStorageCostUsd(afterCleanupBytes);
    const costRatio = planPrice ? costNow / planPrice : null;
    const pct = usedBytes / STORAGE_LIMIT_BYTES;
    const action = recommendAction({ pct, costRatio, oversizedBytes, usedBytes });

    // Roll up platform type totals.
    for (const k of Object.keys(byType)) if (k !== "preparedZip") platformByType[k] += byType[k];
    platformBytes += usedBytes;
    platformEligibleBytes += eligibleBytes;
    platformEligiblePhotos += eligiblePhotos; platformEligibleVideos += eligibleVideos;
    platformEligiblePhotoBytes += eligiblePhotoBytes; platformEligibleVideoBytes += eligibleVideoBytes;

    tenants.push({
      tenantId,
      name: t.businessName || t.name || tenantId,
      plan, planName: planNameFor(plan), planPrice,
      usedBytes, used: fmtBytes(usedBytes),
      pct: +(pct * 100).toFixed(2),
      warnLevel: warnLevel(usedBytes),
      costNow: +costNow.toFixed(2),
      costRatioPct: costRatio != null ? +(costRatio * 100).toFixed(1) : null,
      eligibleBytes, eligibleSaved: fmtBytes(eligibleBytes),
      eligiblePhotos, eligiblePhotoBytes, eligiblePhotoSaved: fmtBytes(eligiblePhotoBytes),
      eligibleVideos, eligibleVideoBytes, eligibleVideoSaved: fmtBytes(eligibleVideoBytes),
      costAfter: +costAfter.toFixed(2),
      oversizedBytes, oversized: fmtBytes(oversizedBytes),
      action,
      otherBytes, other: fmtBytes(otherBytes),
      scannedMediaBytes,
      // Explains the "Other" bucket (counter − attributed scan) without needing R2.
      otherNote: otherBytes > 0
        ? "Counter bytes the gallery-media scan did not attribute (watermarked previews, orphaned objects from deleted galleries, or counter-only entries). Run ?r2=1 for the R2 prefix split."
        : null,
      byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, { bytes: v, pretty: fmtBytes(v) }])),
    });
  }

  tenants.sort((a, b) => b.usedBytes - a.usedBytes);
  largestFiles.sort((a, b) => b.sizeBytes - a.sizeBytes);
  oversizedVideos.sort((a, b) => b.sizeBytes - a.sizeBytes);

  // Retention runs: latest overall, latest dry-run, latest execute.
  let lastRun = null, lastDryRun = null, lastExecute = null;
  try {
    const runSnap = await adminDb.collection("retentionRuns").orderBy("at", "desc").limit(25).get();
    const runs = runSnap.docs.map((d) => d.data());
    // Firestore Timestamps must be converted to ISO strings; passing a raw
    // Timestamp object to the page's `new Date(run.at)` yields "Invalid Date".
    const toIso = (v) => {
      if (!v) return null;
      if (typeof v === "string") return v;
      if (typeof v.toDate === "function") { try { return v.toDate().toISOString(); } catch { return null; } }
      if (typeof v.seconds === "number") return new Date(v.seconds * 1000).toISOString();
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    const norm = (r) => r && ({
      mode: r.mode, at: toIso(r.at),
      eligibleFiles: r.eligibleFiles || 0, eligible: fmtBytes(r.eligibleBytes || 0),
      removedFiles: r.removedFiles || 0, removed: fmtBytes(r.removedBytes || 0),
      videosSkippedLarge: r.videosSkippedLarge || 0, errors: r.errors || 0,
    });
    lastRun     = norm(runs[0]);
    lastDryRun  = norm(runs.find((r) => r.mode === "DRY_RUN"));
    lastExecute = norm(runs.find((r) => r.mode === "EXECUTE"));
  } catch { /* single-field index auto-created; ignore if missing */ }

  // ── Optional read-only R2 prefix diagnostic ────────────────────────────────
  // Attributes each tenant's "Other" gap to real R2 object prefixes. READ-ONLY:
  // it only lists objects (ListObjectsV2) and never writes or deletes anything.
  // Gated behind ?r2=1 (all tenants) or ?r2=<tenantId> (one) because listing is
  // slow at scale and R2 creds are only present on the preview deployment.
  let r2Diag = null;
  const r2Param = new URL(req.url).searchParams.get("r2");
  if (r2Param) {
    if (!r2Configured()) {
      r2Diag = { available: false, reason: "R2 not configured in this environment." };
    } else {
      const targets = r2Param === "1"
        ? tenants
        : tenants.filter((t) => t.tenantId === r2Param);
      const perTenant = [];
      const totals = { galleries: 0, previews: 0, zips: 0, orphaned: 0, unaccounted: 0, objects: 0 };
      let scanned = 0, errors = 0;
      for (const t of targets) {
        const pfx = tenantR2Prefixes(t.tenantId);
        const [galPfx, prevPfx, zipPfx] = pfx;
        try {
          const scan = await scanTenantR2(t.tenantId);
          const galBytes  = scan.byPrefix[galPfx]?.bytes || 0;
          const prevBytes = scan.byPrefix[prevPfx]?.bytes || 0;
          const zipBytes  = scan.byPrefix[zipPfx]?.bytes || 0;
          // Objects in galleries/ beyond what the Firestore media scan attributed
          // are orphans from galleries deleted in Firestore but left in R2.
          const orphaned = Math.max(0, galBytes - (t.scannedMediaBytes || 0));
          // Anything the counter claims beyond what R2 actually holds (or vice
          // versa) that the above categories don't explain.
          const r2Total = scan.totalBytes;
          const unaccounted = Math.max(0, t.usedBytes - r2Total);
          totals.galleries += galBytes; totals.previews += prevBytes; totals.zips += zipBytes;
          totals.orphaned += orphaned; totals.unaccounted += unaccounted; totals.objects += scan.objectCount;
          scanned += 1;
          perTenant.push({
            tenantId: t.tenantId, name: t.name,
            counterBytes: t.usedBytes, counter: fmtBytes(t.usedBytes),
            r2TotalBytes: r2Total, r2Total: fmtBytes(r2Total),
            objects: scan.objectCount,
            galleriesBytes: galBytes, galleries: fmtBytes(galBytes),
            previewsBytes: prevBytes, previews: fmtBytes(prevBytes),
            zipsBytes: zipBytes, zips: fmtBytes(zipBytes),
            orphanedBytes: orphaned, orphaned: fmtBytes(orphaned),
            unaccountedBytes: unaccounted, unaccounted: fmtBytes(unaccounted),
          });
        } catch (e) {
          errors += 1;
          perTenant.push({ tenantId: t.tenantId, name: t.name, error: String(e?.message || e) });
        }
      }
      perTenant.sort((a, b) => (b.r2TotalBytes || 0) - (a.r2TotalBytes || 0));
      r2Diag = {
        available: true,
        scope: r2Param === "1" ? "all" : r2Param,
        scannedTenants: scanned, errors,
        totals: {
          ...Object.fromEntries(
            ["galleries", "previews", "zips", "orphaned", "unaccounted"].map((k) => [k, { bytes: totals[k], pretty: fmtBytes(totals[k]) }]),
          ),
          objects: totals.objects,
        },
        note:
          "Read-only ListObjectsV2 across each tenant's galleries/ previews/ gallery-zips/ prefixes. " +
          "'previews' and 'orphaned' are the usual contents of the 'Other' bucket; 'unaccounted' is counter " +
          "bytes R2 no longer holds. Nothing was modified or deleted.",
        tenants: perTenant,
      };
    }
  }

  // ── Measured per-gallery metrics (Part 8) ───────────────────────────────────
  // Real per-populated-gallery footprint for the target tenant (Nova Coast),
  // feeding measured per-listing sizes into the profitability simulator.
  const galStats = galleryByteStats(measuredGalleryBytes);
  let measuredProfile = null;
  let galleryMetrics = null;
  if (galStats.count > 0) {
    const origBytes = measuredByType.photoOriginal + measuredByType.videoOriginal;
    const webBytes  = measuredByType.webImage + measuredByType.webVideo +
      measuredByType.floorPlan + measuredByType.document;
    const originalGB = origBytes / galStats.count / GB;
    const webGB      = webBytes / galStats.count / GB;
    measuredProfile = {
      original: originalGB,
      web: webGB,
      util: UTIL.typical,
      galleries: galStats.count,
      source: `measured, tenant=${measuredTenantName || measureTenantId}`,
    };
    galleryMetrics = {
      tenantId: measureTenantId,
      tenantName: measuredTenantName,
      populatedGalleries: galStats.count,
      perGallery: {
        medianBytes: galStats.medianBytes, median: fmtBytes(galStats.medianBytes),
        avgBytes: galStats.avgBytes, avg: fmtBytes(galStats.avgBytes),
        maxBytes: galStats.maxBytes, max: fmtBytes(galStats.maxBytes),
        totalBytes: galStats.totalBytes, total: fmtBytes(galStats.totalBytes),
      },
      byType: Object.fromEntries(
        Object.entries(measuredByType).map(([k, v]) => [k, { bytes: v, pretty: fmtBytes(v) }]),
      ),
      perListingGB: { original: +originalGB.toFixed(3), web: +webGB.toFixed(3) },
      note:
        "Measured from real populated galleries (bytes > 0). Median/avg/max are per-gallery " +
        "totals; per-listing original/web GB feed the 'measured' projection scenario below. " +
        "Read-only — nothing was modified.",
    };
  }

  // Platform totals.
  const platformCostNow   = monthlyStorageCostUsd(platformBytes);
  const platformCostAfter = monthlyStorageCostUsd(Math.max(0, platformBytes - platformEligibleBytes));
  const over80 = tenants.filter((t) => t.usedBytes >= WARN_80).length;
  const over90 = tenants.filter((t) => t.usedBytes >= WARN_90).length;
  const near100 = tenants.filter((t) => t.warnLevel === "100").length;
  const needAddon = tenants.filter((t) => t.action === "require_addon").length;

  return Response.json({
    generatedAt: new Date().toISOString(),
    pricing: {
      perGbMonthUsd: R2_STORAGE_USD_PER_GB_MONTH,
      capBytes: STORAGE_LIMIT_BYTES,
      capPretty: fmtBytes(STORAGE_LIMIT_BYTES),
      egressNote:
        "Customer downloads are served directly from R2 using pre-signed URLs and do not stream " +
        "through Vercel. R2 currently has free internet egress, so storage is the primary " +
        "infrastructure cost to monitor.",
    },
    platform: {
      totalTenants: tenants.length,
      totalBytes: platformBytes, totalPretty: fmtBytes(platformBytes),
      costNow: +platformCostNow.toFixed(2),
      costAfter: +platformCostAfter.toFixed(2),
      eligibleBytes: platformEligibleBytes, eligibleSaved: fmtBytes(platformEligibleBytes),
      eligiblePhotos: platformEligiblePhotos, eligibleVideos: platformEligibleVideos,
      eligiblePhotoSaved: fmtBytes(platformEligiblePhotoBytes),
      eligibleVideoSaved: fmtBytes(platformEligibleVideoBytes),
      over80, over90, near100, needAddon,
      oversizedVideos: oversizedVideos.length,
      byType: Object.fromEntries(Object.entries(platformByType).map(([k, v]) => [k, { bytes: v, pretty: fmtBytes(v) }])),
    },
    galleryMetrics,
    projections: buildProjections(R2_STORAGE_USD_PER_GB_MONTH, measuredProfile),
    // Forward-looking scenario at the upcoming R2 rate. Clearly separate from
    // actuals: no reported cost figure above uses this rate.
    projectionsUpcoming: {
      perGbMonthUsd: R2_UPCOMING_USD_PER_GB_MONTH,
      note: "Scenario only — models the upcoming R2 rate. Actual cost figures stay at the current rate.",
      ...buildProjections(R2_UPCOMING_USD_PER_GB_MONTH, measuredProfile),
    },
    storageAddons: {
      note: "Proposed definitions only — not enforced. The flat 10 TB cap is unchanged.",
      proposedPlanAllowanceBytes: PROPOSED_PLAN_ALLOWANCE_BYTES,
      proposedPlanAllowance: Object.fromEntries(
        Object.entries(PROPOSED_PLAN_ALLOWANCE_BYTES).map(([p, b]) => [p, fmtBytes(b)]),
      ),
      tiers: STORAGE_ADDON_TIERS.map((t) => ({ ...t, pretty: fmtBytes(t.bytes) })),
      margins: allAddonMargins(),
    },
    r2Diagnostic: r2Diag,
    tenants,
    oversizedVideos,
    topFiles: largestFiles.slice(0, 20).map((f) => ({ ...f, size: fmtBytes(f.sizeBytes) })),
    retention: { lastRun, lastDryRun, lastExecute },
    preparedZips: {
      ready: preparedReady,
      storageUsed: fmtBytes(preparedZipBytes),
      expiredEligibleForCleanup: preparedExpiredEligible,
      failedJobs,
    },
  });
}
