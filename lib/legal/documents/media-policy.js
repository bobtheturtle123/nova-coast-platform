// lib/legal/documents/media-policy.js
// Media Storage & Retention policy. Adapted from drafts/storage.md. Describes
// the existing listing lifecycle (90-day originals / 365-day renditions /
// +30-day export) in contractual terms. No new storage behavior is introduced.
import { ref } from "./_ref.js";

export default {
  slug: "media-policy",
  title: "Media Storage & Retention Policy",
  version: 1,
  status: "draft",
  consentType: "none",
  requiredFields: ["SUPPORT_EMAIL"],

  build(entity) {
    const supportEmail = ref(entity, "SUPPORT_EMAIL", "our support contact");

    return [
      {
        heading: "When the clock starts",
        blocks: [
          { p: 'Each listing starts a single clock at the first successful media upload. Day 1 begins at that instant, and the listing shows its exact deadlines. Replacements, new uploads, sharing, reopening, and transfers do not reset the clock. Review the remaining time before adding files, and keep independent copies before upload. The Content Safety Policy overrides the ordinary access, export, and deletion schedules for material held under restricted evidence.' },
        ],
      },
      {
        heading: "What remains available",
        blocks: [
          { p: 'For the first 90 days we host accepted originals. At 90 elapsed days originals become eligible for permanent deletion. Through 365 elapsed days we retain optimized photos and video renditions up to 1080p where supported; these may lose resolution, metadata, or quality. Files without a supported rendition, including source projects, expire with the originals. External embeds depend on their host.' },
          { p: 'At 365 elapsed days standard hosting ends, links expire, and remaining media becomes eligible for permanent deletion. An approved paid extension preserves only the renditions and period identified in that extension order. Buy an extension before expiration. Extensions cannot recover deleted originals.' },
        ],
      },
      {
        heading: "Capacity and delivery",
        blocks: [
          { p: 'Your order specifies storage, listing, transfer, and file limits. Additional capacity requires prior approval. We may reserve limited completion capacity for an already-approved delivery; this gives no continuing entitlement or guarantee. We may pause new uploads, transfers, or processing to contain excess usage or abuse.' },
        ],
      },
      {
        heading: "Account closure and recovery",
        blocks: [
          { p: `At the service end date, public hosting stops and paid extensions end unless their order expressly survives. For 30 days, authorized administrators may export remaining eligible files and business records; earlier ordinary file deadlines still apply, so export promptly. After that window we may delete remaining workspace data. Ask ${supportEmail} for a secure alternative if your access is restricted.` },
          { p: 'A deletion request, rights complaint, safety risk, or legal requirement may restrict access sooner. Legal holds, necessary financial and security records, and restricted backup cycles follow the Privacy Notice and the Data Processing Addendum. A backup is not an export service. We cannot guarantee recovery, and we cannot delete independent copies held by recipients.' },
        ],
      },
    ];
  },
};
