// lib/legal/registry.js
// ─────────────────────────────────────────────────────────────────────────────
// Versioned legal-document registry — the core of the "legal center".
//
// Each document is a structured, entity-driven definition with an explicit
// version and lifecycle status. Content is built from the configurable legal
// entity (lib/legal/entity.js) so the operator can be decided later with no
// edits to the document text.
//
// LIFECYCLE
//   status: "draft"      → never served publicly, may reference UNRESOLVED fields
//   status: "published"  → served at /legal/<slug>; the build gate requires that
//                          every entity field the document needs is resolved and
//                          that the content carries no placeholders.
//
// IMMUTABILITY / EVIDENCE
// buildDocument() returns a frozen, deterministically-ordered structure plus a
// stable content hash. Binding acceptance (Phase 3) stores { slug, version,
// hash } so we can prove exactly which text a user agreed to, and detect if a
// published version was ever altered after acceptance.
//
// This module is PURE: no Firestore, no network, no secrets. Document text is
// contractual policy, not private owner notes.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from "node:crypto";
import { getLegalEntity, UNRESOLVED } from "./entity.js";

// Registered document builders. Each exports { slug, title, version, status,
// consentType, requiredFields, build(entity) -> sections }.
import terms from "./documents/terms.js";
import privacy from "./documents/privacy.js";
import acceptableUse from "./documents/acceptable-use.js";
import prohibitedContent from "./documents/prohibited-content.js";
import mediaPolicy from "./documents/media-policy.js";
import payments from "./documents/payments.js";
import billing from "./documents/billing.js";
import portal from "./documents/portal.js";
import client from "./documents/client.js";
import copyright from "./documents/copyright.js";
import cookies from "./documents/cookies.js";
import messaging from "./documents/messaging.js";
import dpa from "./documents/dpa.js";

const DOCUMENTS = Object.freeze([
  terms,
  privacy,
  acceptableUse,
  prohibitedContent,
  mediaPolicy,
  payments,
  billing,
  portal,
  client,
  copyright,
  cookies,
  messaging,
  dpa,
]);

const CONSENT_TYPES = new Set([
  "registration",
  "subscription",
  "client",
  "service",
  "marketing",
  "none",
]);

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

/** Stable JSON for hashing: sorts object keys recursively. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** List registry documents (metadata only, no built content). */
export function listDocuments() {
  return DOCUMENTS.map((d) => ({
    slug: d.slug,
    title: d.title,
    version: d.version,
    status: d.status,
    consentType: d.consentType,
  }));
}

export function getDefinition(slug) {
  return DOCUMENTS.find((d) => d.slug === slug) || null;
}

/**
 * Build a document's resolved content + evidence hash. Never throws for an
 * unresolved field (drafts are allowed to be incomplete); instead it reports
 * which required fields are missing so callers/gates can decide.
 *
 * @returns {null | {
 *   slug, title, version, status, consentType,
 *   sections, missingFields: string[], hash: string
 * }}
 */
export function buildDocument(slug) {
  const def = getDefinition(slug);
  if (!def) return null;
  const entity = getLegalEntity();
  const required = Array.isArray(def.requiredFields) ? def.requiredFields : [];
  const missingFields = required.filter((f) => entity[f] === UNRESOLVED);
  const sections = def.build(entity);
  const core = { slug: def.slug, version: def.version, consentType: def.consentType, sections };
  const hash = createHash("sha256").update(stableStringify(core)).digest("hex");
  return deepFreeze({
    slug: def.slug,
    title: def.title,
    version: def.version,
    status: def.status,
    consentType: def.consentType,
    sections,
    missingFields,
    hash,
  });
}

/**
 * Validate the whole registry. Used by the build gate.
 *   - every document has a valid slug/version/status/consentType
 *   - no two documents share a slug
 *   - every PUBLISHED document has zero missing required fields
 *   - no built section text contains an unresolved [[PLACEHOLDER]] token
 *
 * @returns {{ errors: string[], summary: object }}
 */
export function validateRegistry() {
  const errors = [];
  const seen = new Set();
  const summary = { total: DOCUMENTS.length, published: 0, draft: 0 };

  for (const def of DOCUMENTS) {
    if (!def.slug || !/^[a-z0-9-]+$/.test(def.slug)) {
      errors.push(`invalid slug: ${JSON.stringify(def.slug)}`);
      continue;
    }
    if (seen.has(def.slug)) errors.push(`duplicate slug: ${def.slug}`);
    seen.add(def.slug);

    if (!Number.isInteger(def.version) || def.version < 1) {
      errors.push(`${def.slug}: version must be a positive integer`);
    }
    if (def.status !== "draft" && def.status !== "published") {
      errors.push(`${def.slug}: status must be draft|published`);
    }
    if (!CONSENT_TYPES.has(def.consentType)) {
      errors.push(`${def.slug}: unknown consentType ${JSON.stringify(def.consentType)}`);
    }

    const built = buildDocument(def.slug);
    if (!built) {
      errors.push(`${def.slug}: failed to build`);
      continue;
    }
    if (def.status === "published") {
      summary.published += 1;
      if (built.missingFields.length) {
        errors.push(
          `${def.slug}: published but missing required entity fields: ${built.missingFields.join(", ")}`
        );
      }
    } else {
      summary.draft += 1;
    }

    const flat = stableStringify(built.sections);
    const ph = flat.match(/\[\[[^\]]+\]\]/g);
    if (ph) errors.push(`${def.slug}: unresolved placeholder(s) in content: ${[...new Set(ph)].join(", ")}`);
  }

  return { errors, summary };
}
