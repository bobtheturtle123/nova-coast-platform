// lib/legal/consentBundle.js
// ─────────────────────────────────────────────────────────────────────────────
// Thin glue between the versioned registry and the EXISTING registration /
// checkout flows. It resolves which published documents a given acceptance
// action covers, and records a binding, immutable acceptance for them.
//
// DESIGN — non-blocking + fail-closed, in that order of priority:
//   • It only ever considers PUBLISHED documents. While the operator is
//     undecided and every document is a draft, publishedDocsForAction() returns
//     [] and nothing is required or recorded — so preview signup/checkout is
//     never interrupted.
//   • Once documents are published AND LEGAL_CHALLENGE_SECRET is configured, an
//     acceptance is recorded as immutable evidence bound to {slug,version,hash}.
//   • actionRequiresAcceptance() lets a flow REQUIRE the checkbox only when there
//     is in fact a published document to accept. No published docs → no gate.
//
// This module adds no new storage system: recordActionAcceptance() reuses the
// existing acceptance evidence collection (tenants/{tid}/legalAcceptances) via
// lib/legal/acceptance.js. Firestore is loaded lazily there, so importing this
// module is side-effect free and unit-testable.
// ─────────────────────────────────────────────────────────────────────────────

import { listDocuments, buildDocument } from "./registry.js";
import { issueChallenge, recordAcceptance } from "./acceptance.js";

// A document's consentType maps 1:1 to an acceptance action. consentType "none"
// documents (privacy, cookies, dpa, media-policy, copyright, messaging) are
// informational notices, not affirmatively accepted, so they are never bundled.
const ACTION_BY_CONSENT_TYPE = Object.freeze({
  registration: "registration",
  subscription: "subscription",
  client: "client",
  service: "service",
  marketing: "marketing",
});

/**
 * Published documents covered by an acceptance action, each with the exact
 * version + content hash that evidence will bind to. Empty while docs are draft.
 * @returns {{ slug, version, hash, title, consentType }[]}
 */
export function publishedDocsForAction(action) {
  return listDocuments()
    .filter((d) => d.status === "published" && ACTION_BY_CONSENT_TYPE[d.consentType] === action)
    .map((d) => {
      const built = buildDocument(d.slug);
      return { slug: built.slug, version: built.version, hash: built.hash, title: built.title, consentType: d.consentType };
    });
}

/** True only when there is at least one PUBLISHED document to accept for `action`. */
export function actionRequiresAcceptance(action) {
  return publishedDocsForAction(action).length > 0;
}

/**
 * Issue + consume an acceptance challenge in-process and append an immutable
 * evidence record. Never throws; returns a reason when it did not record so the
 * caller can proceed (registration/checkout must not fail on legal plumbing).
 *
 * Reasons: "no-published-docs" (nothing in force yet) · "challenge-unavailable"
 * (LEGAL_CHALLENGE_SECRET not configured) · verifyChallenge reasons · "error".
 *
 * @returns {Promise<{ recorded: boolean, reason?: string, id?: string, docs: object[] }>}
 */
export async function recordActionAcceptance({ tenantId, subjectId, action, ip, userAgent, method = "checkbox", db } = {}) {
  const docs = publishedDocsForAction(action);
  if (!docs.length) return { recorded: false, reason: "no-published-docs", docs };
  try {
    const bindDocs = docs.map(({ slug, version, hash }) => ({ slug, version, hash }));
    const challenge = issueChallenge({ tenantId, action, subjectId, docs: bindDocs });
    if (!challenge) return { recorded: false, reason: "challenge-unavailable", docs };
    const res = await recordAcceptance({ token: challenge.token, tenantId, action, subjectId, ip, userAgent, method, db });
    return { recorded: !!res.ok, reason: res.ok ? undefined : res.reason, id: res.id, docs };
  } catch (err) {
    return { recorded: false, reason: "error", docs };
  }
}

/** Best-effort client IP from standard proxy headers (for evidence only). */
export function clientIpFrom(req) {
  try {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim();
    return req.headers.get("x-real-ip") || null;
  } catch {
    return null;
  }
}
