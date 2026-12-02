// scripts/restructure-novacoast-catalog.js
// ─────────────────────────────────────────────────────────────────────────────
// Nova Coast Media — Kyoria service & package restructure (account-scoped).
//
// SAFE BY DESIGN:
//   • DRY-RUN by default. It only reads + prints a full plan. Nothing is written
//     unless you pass --commit.
//   • Resolves the tenant strictly from the owner EMAIL, then writes ONLY under
//     tenants/{thatTenantId}/...  — no other account can be touched.
//   • Backs up the ENTIRE current catalog (packages/services/addons + the
//     tenant's pricingConfig) to a timestamped JSON file BEFORE any write.
//   • Idempotent: updates in place (merge) by id/name, preserves thumbnails,
//     mediaUrls, createdAt, booking history, promo codes, retainers,
//     integrations and every unrelated service.
//   • Never uploads or changes images.
//
// USAGE:
//   node scripts/restructure-novacoast-catalog.js                 # dry run (default email)
//   node scripts/restructure-novacoast-catalog.js --email you@x   # dry run, explicit email
//   node scripts/restructure-novacoast-catalog.js --commit        # APPLY changes
//   node scripts/restructure-novacoast-catalog.js --commit --retire-ids=idA,idB
//                                                                  # also deactivate old video svc ids
//
// Requires FIREBASE_SERVICE_ACCOUNT_JSON in .env.local (the Firebase Admin
// service-account JSON). If it is missing, the script stops with a clear note.
// ─────────────────────────────────────────────────────────────────────────────

require("dotenv").config({ path: ".env.local" });

const fs   = require("fs");
const path = require("path");

const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth }             = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

// ─── Args ─────────────────────────────────────────────────────────────────────
const argv   = process.argv.slice(2);
const COMMIT = argv.includes("--commit");
const getArg = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : null;
};
const EMAIL     = getArg("email") || "complexdesign123@gmail.com";
const RETIRE    = (getArg("retire-ids") || "").split(",").map((s) => s.trim()).filter(Boolean);
const FORCE     = argv.includes("--force"); // proceed even if businessName doesn't look like Nova Coast

// ─── Credential guard ───────────────────────────────────────────────────────────
const rawSA = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "";
if (!rawSA.trim()) {
  console.error(`
╳ FIREBASE_SERVICE_ACCOUNT_JSON is not set in .env.local.

  This script needs your Firebase Admin service-account JSON to reach your
  Kyoria data. The value lives only in your Vercel project. To run locally:

    1) Vercel → Project "kyoriaos" → Settings → Environment Variables →
       copy FIREBASE_SERVICE_ACCOUNT_JSON, OR run:  vercel env pull .env.local
    2) Ensure .env.local has a single-line value:
       FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
    3) Re-run this script.
`);
  process.exit(1);
}
let serviceAccount;
try {
  serviceAccount = JSON.parse(rawSA);
} catch (e) {
  console.error("╳ FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON:", e.message);
  process.exit(1);
}
initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

// ─── Tiers (7 bands — adds XXXL = 10,001+ by splitting today's 8,500+ top) ──────
// The first FIVE breakpoints (800/2500/4000/6000/8500) are UNCHANGED; the old
// top tier "8,500+" is split into XXL (8,501–10,000) and XXXL (10,001+).
const BIG = 1_000_000_000; // Firestore can't store Infinity
const NEW_TIERS = [
  { name: "Tiny",   label: "Up to 800 sq ft",      max: 800   },
  { name: "Small",  label: "801 – 2,500 sq ft",    max: 2500  },
  { name: "Medium", label: "2,501 – 4,000 sq ft",  max: 4000  },
  { name: "Large",  label: "4,001 – 6,000 sq ft",  max: 6000  },
  { name: "XL",     label: "6,001 – 8,500 sq ft",  max: 8500  },
  { name: "XXL",    label: "8,501 – 10,000 sq ft", max: 10000 },
  { name: "XXXL",   label: "10,001+ sq ft",        max: BIG   },
];
const TIER_NAMES = NEW_TIERS.map((t) => t.name);

// Build a 7-key priceTiers object from a positional array.
const T = (tiny, small, medium, large, xl, xxl, xxxl) => ({
  Tiny: tiny, Small: small, Medium: medium, Large: large, XL: xl, XXL: xxl, XXXL: xxxl,
});

// ─── Pricing-math helpers (mirror lib/catalogUtils.js) ──────────────────────────
function getSqftTier(sqft) {
  const val = parseInt(sqft, 10);
  if (!val || val <= 0) return null;
  for (const tier of NEW_TIERS) if (val <= tier.max) return tier.name;
  return NEW_TIERS[NEW_TIERS.length - 1].name;
}
function getItemPrice(item, tier) {
  if (item.priceTiers && tier && item.priceTiers[tier] !== undefined) return item.priceTiers[tier];
  return item.price ?? 0;
}

// ─── Target catalog definitions (exact spec titles/descriptions/pricing) ────────

// Packages keyed by a matcher so we update the live doc in place (preserve id).
const PACKAGES = [
  {
    key: "essentials",
    matchIds:   ["essentials-package", "essentials-listing-package"],
    matchName:  /essential/i,
    name:       "Essentials Listing Package",
    tagline:    "Professional Photography",
    description:
      "Launch your listing with polished, professional photography, stunning aerial imagery, and virtual twilight. Everything you need to make a strong first impression and present your property with confidence.",
    featured:   false,
    sortOrder:  0,
    priceTiers: T(449, 499, 575, 649, 749, 849, 949),
    includeMatch: [
      /classic daytime/i, /drone/i, /virtual twilight|digital twilight/i,
    ],
    inclusions: [
      "Classic Daytime Photography", "Drone Photography",
      "Virtual Twilight Photography", "24-Hour Photo Turnaround",
    ],
  },
  {
    key: "plus",
    matchIds:   ["plus-package", "plus-listing-package"],
    matchName:  /\bplus\b/i,
    name:       "Plus Listing Package",
    tagline:    "Photography + Social Video",
    description:
      "Bring your listing to life with professional photography, aerial imagery, and a dedicated vertical listing reel. Designed for agents looking to capture attention across the MLS and social media. The Starter Listing Reel does not include architectural detail shots or an on-camera agent feature.",
    featured:   false,
    sortOrder:  1,
    priceTiers: T(699, 749, 849, 949, 1099, 1249, 1399),
    includeMatch: [
      /classic daytime/i, /drone/i, /starter listing reel/i,
      /virtual twilight|digital twilight/i, /single.property website|property website/i,
    ],
    inclusions: [
      "Classic Daytime Photography", "Drone Photography", "Starter Listing Reel",
      "Virtual Twilight Photography", "Single-Property Website", "24-Hour Photo Turnaround",
    ],
  },
  {
    key: "prime",
    matchIds:   ["prime-package", "prime-listing-package"],
    matchName:  /prime/i,
    name:       "Prime Listing Package",
    tagline:    "Complete Listing Marketing",
    description:
      "Elevate your listing and personal brand with premium social-first video, professional photography, and immersive 3D coverage. Prime delivers a complete marketing experience designed to help both the property and the agent stand out. The agent intro, outro, and architectural detail footage are included in the Signature Listing Reel and do not generate additional charges.",
    featured:   true, // renders the "Recommended for most listings" ribbon
    sortOrder:  2,
    priceTiers: T(999, 1099, 1199, 1349, 1499, 1699, 1899),
    includeMatch: [
      /classic daytime/i, /drone/i, /signature listing reel/i, /zillow 3d/i,
      /interactive floor plan|2d floor|floor plan/i, /virtual twilight|digital twilight/i,
      /property (line )?outline/i, /single.property website|property website/i,
    ],
    inclusions: [
      "Classic Daytime Photography", "Drone Photography", "Signature Listing Reel",
      "On-Camera Agent Intro & Outro", "Architectural Detail Footage", "Zillow 3D Home Tour",
      "Interactive Floor Plan", "Virtual Twilight Photography", "Property Line Outline",
      "Single-Property Website", "24-Hour Photo Turnaround",
    ],
  },
  {
    key: "signature",
    matchIds:   ["signature-package", "signature-listing-package"],
    matchName:  /signature/i,
    name:       "Signature Listing Package",
    tagline:    "Luxury Cinematic Production",
    description:
      "Give your listing an exceptional market debut with luxury photography, cinematic storytelling, premium social media video, true twilight photography, and immersive 3D coverage. Our most comprehensive production experience is designed for exceptional properties and agents who demand more from their marketing. The cinematic film and vertical reel are two distinct deliverables — the vertical reel is intentionally filmed for vertical delivery, not cropped from the horizontal film. The on-camera agent introduction and outro are included in the vertical reel; an agent-led horizontal cinematic film remains an optional upgrade.",
    featured:   false,
    sortOrder:  3,
    priceTiers: T(1899, 2099, 2299, 2499, 2799, 2999, 3199),
    includeMatch: [
      /luxury daytime|signature luxury/i, /drone/i, /cinematic listing film|cinematic property/i,
      /signature listing reel/i, /true twilight|^twilight/i, /zillow 3d/i,
      /interactive floor plan|floor plan/i, /property (line )?outline/i,
      /single.property website|property website/i,
    ],
    inclusions: [
      "Signature Luxury Daytime Photography", "Drone Photography",
      "Cinematic Listing Film (1–3 Minutes)", "Signature Listing Reel",
      "On-Camera Agent Intro & Outro (Vertical Reel)", "Architectural Detail Footage",
      "True Twilight Photography", "Zillow 3D Home Tour", "Interactive Floor Plan",
      "Property Line Outline", "Single-Property Website", "24-Hour Photo Turnaround",
    ],
  },
];

// Three differentiated video services (created/updated by stable id).
const VIDEO_SERVICES = [
  {
    id:   "starter-listing-reel",
    matchName: /starter listing reel|starter reel/i,
    name: "Starter Listing Reel",
    description:
      "Capture attention on social media with a short, professionally produced vertical listing reel (9:16, 15–30 seconds) highlighting your property's strongest features. Designed for Instagram Reels, Facebook, and other social platforms. Includes interior and exterior footage, property highlights, music and professional editing, dedicated vertical delivery, and a social-ready video. Does not include architectural detail shots, an on-camera agent feature, custom scripting, or advanced storytelling. This is a dedicated vertical production, not a cropped version of a horizontal video.",
    sortOrder:  10,
    priceTiers: T(299, 349, 399, 449, 499, 549, 599),
  },
  {
    id:   "signature-listing-reel",
    matchName: /signature listing reel|signature social media reel|signature reel|social media reel/i,
    name: "Signature Listing Reel",
    description:
      "Stand out on social media with a premium vertical listing reel (9:16, 30–60 seconds) combining cinematic property footage, architectural details, and an on-camera agent feature. Includes cinematic interior and exterior footage, architectural detail shots, aerial video where permitted, on-camera agent introduction and outro, creative direction, basic hook and closing CTA development, premium editing, color grading and sound design, and dedicated vertical filming and delivery. The agent feature is included in the price and may be omitted at the client's preference without changing the price.",
    sortOrder:  11,
    priceTiers: T(449, 499, 549, 599, 699, 799, 899),
  },
  {
    id:   "cinematic-listing-film",
    matchName: /cinematic listing film|cinematic property video/i,
    name: "Cinematic Listing Film",
    description:
      "Showcase your property through a fully produced cinematic listing film (16:9, 1–3 minutes) that captures its architecture, atmosphere, and lifestyle. Combining intentional storytelling, cinematic camera movement, and premium post-production. Includes cinematic interior and exterior footage, architectural and lifestyle detail shots, cinematic aerial footage where permitted, creative direction and visual storytelling, professional editing, cinematic color grading, music and premium sound design, and high-resolution horizontal delivery. An on-camera agent feature is available as an optional upgrade.",
    sortOrder:  12,
    priceTiers: T(1049, 1149, 1249, 1349, 1499, 1649, 1799),
  },
];

// Upgrades / add-ons (created/updated by stable id). FIXED unless noted tiered.
const UPGRADES = [
  {
    id:   "upgrade-starter-to-signature-reel",
    name: "Upgrade: Starter Reel to Signature Reel",
    description:
      "Upgrade your Starter Listing Reel to a premium Signature Listing Reel featuring architectural details, cinematic footage, and an on-camera agent introduction and outro. Replaces the Starter Reel — it does not add a second video deliverable.",
    pricingModel: "TIER_BASED",
    priceTiers:   T(150, 150, 150, 150, 200, 250, 300),
    showWithMatch: /starter listing reel|plus listing package/i,
  },
  {
    id:   "upgrade-cinematic-agent-feature",
    name: "Upgrade: Cinematic Film Agent Feature",
    description:
      "Become part of your property's cinematic story with an on-camera agent feature, creative direction, and additional filming designed to introduce the property and strengthen your personal brand. Offered for the Cinematic Listing Film and Signature Listing Package only. Not charged for the agent intro/outro already included in the Signature Listing Reel.",
    pricingModel: "FIXED",
    price: 349, priceLabel: "$349 flat",
    showWithMatch: /cinematic listing film|signature listing package/i,
  },
  {
    id:   "addon-vertical-social-edit",
    name: "Vertical Social Edit",
    description:
      "A social-media-ready vertical edit repurposed from existing compatible cinematic video footage. This is an editing add-on — it does not include additional filming, an agent feature, or dedicated vertical production. Not equivalent to the Starter or Signature Listing Reel.",
    pricingModel: "FIXED",
    price: 125, priceLabel: "$125 flat",
    showWithMatch: /cinematic listing film|signature listing package/i,
  },
  {
    id:   "upgrade-true-twilight",
    name: "Upgrade: True Twilight Photography",
    description:
      "Upgrade included Virtual Twilight Photography to True Twilight Photography. Price shown already applies the $39 virtual-twilight credit. Available for Essentials, Plus, and Prime (Signature already includes True Twilight).",
    pricingModel: "TIER_BASED",
    priceTiers:   T(260, 286, 336, 386, 436, 486, 560),
    showWithMatch: /essentials listing package|plus listing package|prime listing package/i,
  },
];

// Explicit 10,001+ (XXXL) prices for PRESERVED tiered services (user-supplied).
// Matched by name keyword. Services not matched here carry forward their own XXL.
const PRESERVED_XXXL = [
  { re: /classic daytime/i,                price: 699 },
  { re: /luxury daytime|signature luxury/i, price: 949 },
  { re: /true twilight|^twilight( photography)?$|real twilight/i, price: 599 },
  { re: /\bdrone\b/i,                      price: 240 },
  { re: /zillow 3d/i,                      price: 699 },
  { re: /matterport/i,                     price: 699 },
  { re: /2d floor/i,                       price: 229 },
  { re: /3d floor/i,                       price: 329 },
  { re: /day.?to.?night/i,                 price: 499 },
];

// ─── Helpers ────────────────────────────────────────────────────────────────────
async function readColl(tenantId, name) {
  const snap = await db.collection("tenants").doc(tenantId).collection(name).get();
  return snap.docs.map((d) => ({ _ref: d.ref, ...d.data(), id: d.data().id || d.id }));
}
const money = (n) => (n == null ? "—" : `$${Number(n).toLocaleString()}`);

// Resolve inclusion regexes → existing SERVICE/ADDON ids (for booking-card checkmarks).
function resolveIncludes(matchers, services, addons) {
  const pool = [...services, ...addons];
  const ids = [];
  for (const re of matchers) {
    const hit = pool.find((p) => re.test(p.name || ""));
    if (hit && !ids.includes(hit.id)) ids.push(hit.id);
  }
  return ids;
}

// ─── Main ───────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log(`Nova Coast catalog restructure — ${COMMIT ? "COMMIT (writing)" : "DRY RUN (no writes)"}`);
  console.log(`${"═".repeat(70)}`);

  // 1) Resolve tenant strictly from owner email
  const user = await getAuth().getUserByEmail(EMAIL);
  const snap = await db.collection("tenants").where("ownerUid", "==", user.uid).limit(2).get();
  if (snap.empty) { console.error(`╳ No tenant owned by ${EMAIL}`); process.exit(1); }
  if (snap.size > 1) { console.error(`╳ Multiple tenants own ${EMAIL} — refusing to guess.`); process.exit(1); }

  const tenantRef  = snap.docs[0].ref;
  const tenantId   = snap.docs[0].id;
  const tenantData = snap.docs[0].data();
  const bizName    = tenantData.businessName || tenantData.name || "(unnamed)";
  console.log(`\nAccount : ${EMAIL}`);
  console.log(`Tenant  : ${tenantId}  —  ${bizName}`);

  if (!/nova\s*coast/i.test(bizName) && !FORCE) {
    console.error(`\n╳ Business name "${bizName}" doesn't look like "Nova Coast Media".`);
    console.error(`  If this IS the right account, re-run with --force. Stopping to be safe.`);
    process.exit(1);
  }

  // 2) Read current catalog
  const [packages, services, addons] = await Promise.all([
    readColl(tenantId, "packages"),
    readColl(tenantId, "services"),
    readColl(tenantId, "addons"),
  ]);
  const oldPricingConfig = tenantData.pricingConfig || null;

  console.log(`\nCurrent catalog: ${packages.length} packages, ${services.length} services, ${addons.length} add-ons`);
  console.log(`Current pricingConfig: ${oldPricingConfig ? `${(oldPricingConfig.tiers||[]).length || "default"} tiers, mode=${oldPricingConfig.mode||"sqft"}` : "none (defaults to 6 tiers)"}`);

  // 3) BACKUP (always, before any write)
  const stamp   = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.join(process.cwd(), "catalog-backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, `catalog-backup-${tenantId}-${stamp}.json`);
  const strip = (arr) => arr.map(({ _ref, ...rest }) => rest);
  fs.writeFileSync(backupFile, JSON.stringify({
    tenantId, businessName: bizName, savedAt: new Date().toISOString(),
    pricingConfig: oldPricingConfig,
    packages: strip(packages), services: strip(services), addons: strip(addons),
  }, null, 2));
  console.log(`\n✓ Backup written: ${backupFile}`);

  // 4) Build the write plan
  const writes = []; // { label, coll, id, data (merge), note }

  // 4a) pricingConfig → 7 tiers (preserve mode/unit/other fields)
  const newPricingConfig = {
    ...(oldPricingConfig || {}),
    mode: oldPricingConfig?.mode || "sqft",
    unit: oldPricingConfig?.unit || "sqft",
    tiers: NEW_TIERS.map((t) => ({ name: t.name, label: t.label, max: t.max })),
  };
  writes.push({ label: "tenant.pricingConfig → 7 tiers", kind: "tenant", data: { pricingConfig: newPricingConfig } });

  // 4b) Packages
  const usedPkgIds = new Set();
  for (const spec of PACKAGES) {
    let doc = packages.find((p) => spec.matchIds.includes(p.id) && !usedPkgIds.has(p.id))
           || packages.find((p) => spec.matchName.test(p.name || "") && !usedPkgIds.has(p.id));
    const id = doc?.id || spec.matchIds[0];
    if (doc) usedPkgIds.add(doc.id);
    const includes = resolveIncludes(spec.includeMatch, services, addons);
    const data = {
      id, name: spec.name, tagline: spec.tagline, description: spec.description,
      featured: spec.featured, active: true, pricingModel: "TIER_BASED",
      priceTiers: spec.priceTiers, includes, features: spec.inclusions,
      sortOrder: spec.sortOrder,
    };
    writes.push({
      label: `package "${spec.name}"`, kind: "packages", id, data, isNew: !doc,
      note: `${doc ? `update ${doc.id}` : "CREATE"} · includes resolved: ${includes.length}/${spec.includeMatch.length}`,
    });
  }

  // 4c) Video services (upsert by stable id, else match by name)
  const usedSvcIds = new Set();
  for (const spec of VIDEO_SERVICES) {
    let doc = services.find((s) => s.id === spec.id)
           || services.find((s) => spec.matchName.test(s.name || "") && !usedSvcIds.has(s.id));
    const id = doc?.id || spec.id;
    if (doc) usedSvcIds.add(doc.id);
    writes.push({
      label: `video service "${spec.name}"`, kind: "services", id, isNew: !doc,
      data: { id, name: spec.name, description: spec.description, active: true,
              pricingModel: "TIER_BASED", priceTiers: spec.priceTiers, sortOrder: spec.sortOrder },
      note: doc ? `update ${doc.id}` : "CREATE",
    });
  }

  // 4d) Upgrades / add-ons
  for (const spec of UPGRADES) {
    const doc = addons.find((a) => a.id === spec.id);
    const showWith = spec.showWithMatch
      ? [...PACKAGES, ...VIDEO_SERVICES].filter((x) => spec.showWithMatch.test(x.name)).map((x) =>
          (x.matchIds ? (x.matchIds[0]) : x.id))
      : [];
    const data = {
      id: spec.id, name: spec.name, description: spec.description, active: true,
      pricingModel: spec.pricingModel, showWith,
    };
    if (spec.pricingModel === "TIER_BASED") data.priceTiers = spec.priceTiers;
    else { data.price = spec.price; data.priceLabel = spec.priceLabel; }
    writes.push({
      label: `add-on/upgrade "${spec.name}"`, kind: "addons", id: spec.id, isNew: !doc,
      data, note: doc ? `update ${spec.id}` : "CREATE",
    });
  }

  // 4e) Preserved tiered services → add/refresh XXXL (10,001+) key only.
  const flaggedCarryForward = [];
  const specialIds = new Set([
    ...VIDEO_SERVICES.map((v) => v.id),
    ...usedSvcIds,
  ]);
  for (const s of services) {
    if (specialIds.has(s.id)) continue;                 // handled above
    if (!s.priceTiers || typeof s.priceTiers !== "object") continue; // flat svc → leave alone
    const hasXXXL = s.priceTiers.XXXL !== undefined;
    const override = PRESERVED_XXXL.find((p) => p.re.test(s.name || ""));
    const xxlVal   = s.priceTiers.XXL ?? s.priceTiers[Object.keys(s.priceTiers).pop()];
    const xxxl     = override ? override.price : xxlVal;
    if (!override) flaggedCarryForward.push(`${s.name} (XXXL = carry-forward ${money(xxxl)})`);
    if (s.priceTiers.XXXL === xxxl) continue;            // already correct → skip
    writes.push({
      label: `preserve service "${s.name}" → XXXL`, kind: "services", id: s.id, isNew: false,
      data: { priceTiers: { ...s.priceTiers, XXXL: xxxl } },
      note: `${override ? "spec price" : "carry-forward XXL"} → XXXL ${money(xxxl)}`,
      mergeTiers: true,
    });
  }

  // 4f) Same for preserved tiered ADD-ONS (e.g. floor plans stored as addons)
  for (const a of addons) {
    if (UPGRADES.some((u) => u.id === a.id)) continue;
    if (!a.priceTiers || typeof a.priceTiers !== "object") continue;
    const override = PRESERVED_XXXL.find((p) => p.re.test(a.name || ""));
    const xxlVal   = a.priceTiers.XXL ?? a.priceTiers[Object.keys(a.priceTiers).pop()];
    const xxxl     = override ? override.price : xxlVal;
    if (!override) flaggedCarryForward.push(`${a.name} [add-on] (XXXL = carry-forward ${money(xxxl)})`);
    if (a.priceTiers.XXXL === xxxl) continue;
    writes.push({
      label: `preserve add-on "${a.name}" → XXXL`, kind: "addons", id: a.id, isNew: false,
      data: { priceTiers: { ...a.priceTiers, XXXL: xxxl } },
      note: `${override ? "spec price" : "carry-forward"} → XXXL ${money(xxxl)}`,
      mergeTiers: true,
    });
  }

  // 5) Print the plan
  console.log(`\n${"─".repeat(70)}\nPLAN (${writes.length} writes)\n${"─".repeat(70)}`);
  for (const w of writes) {
    const tag = w.isNew ? "＋CREATE" : " ·edit ";
    console.log(`  [${tag}] ${w.label}${w.note ? `  — ${w.note}` : ""}`);
  }
  if (RETIRE.length) {
    console.log(`\n  Will DEACTIVATE (active:false, history preserved): ${RETIRE.join(", ")}`);
  }

  // 6) Write (only with --commit)
  if (!COMMIT) {
    console.log(`\n${"─".repeat(70)}`);
    console.log(`DRY RUN complete — nothing was written. Review the plan above.`);
    console.log(`Re-run with  --commit  to apply. Backup is already saved.`);
    printVerification(PACKAGES);
    return;
  }

  console.log(`\nWriting…`);
  for (const w of writes) {
    if (w.kind === "tenant") { await tenantRef.set(w.data, { merge: true }); }
    else { await tenantRef.collection(w.kind).doc(String(w.id)).set(w.data, { merge: true }); }
    console.log(`  ✓ ${w.label}`);
  }
  for (const id of RETIRE) {
    await tenantRef.collection("services").doc(id).set({ active: false }, { merge: true });
    console.log(`  ✓ deactivated service ${id}`);
  }

  // 7) Verify — read back and price the 7 test properties against the spec
  console.log(`\n${"─".repeat(70)}\nVERIFICATION (read-back pricing)\n${"─".repeat(70)}`);
  const freshPkgs = await readColl(tenantId, "packages");
  printVerification(PACKAGES, freshPkgs);

  console.log(`\nServices carried forward at XXL (no explicit 10,001+ price — please review):`);
  flaggedCarryForward.forEach((f) => console.log(`   • ${f}`));

  console.log(`\n✓ Done. Backup: ${backupFile}`);
  console.log(`  To roll back, re-import the backup JSON (set each doc from the file).`);
}

// Price the 7 spec test sizes and (if live docs given) assert vs expected.
function printVerification(pkgSpecs, livePkgs) {
  const TESTS = [700, 2500, 3200, 5000, 7200, 9200, 11000];
  console.log(`\n  sizes: ${TESTS.join(", ")} sq ft`);
  for (const spec of pkgSpecs) {
    const expected = TIER_NAMES.map((t) => spec.priceTiers[t]);
    const live = livePkgs?.find((p) => (p.name || "") === spec.name);
    const row = TESTS.map((sq) => {
      const tier = getSqftTier(sq);
      const exp  = spec.priceTiers[tier];
      if (!live) return money(exp);
      const got  = getItemPrice(live, tier);
      return got === exp ? money(got) : `✗${money(got)}≠${money(exp)}`;
    });
    const ok = live ? row.every((r) => !r.startsWith("✗")) : "(dry-run, expected)";
    console.log(`   ${spec.name.padEnd(28)} ${row.join("  ")}  ${live ? (ok ? "PASS" : "FAIL") : ""}`);
  }
}

main().catch((e) => { console.error("\n╳ Error:", e.message); process.exit(1); });
