// lib/legal/documents/_ref.js
// ─────────────────────────────────────────────────────────────────────────────
// Shared entity-reference helper for legal document modules.
//
// Resolves a configurable legal-entity field (lib/legal/entity.js) to display
// text, or a NEUTRAL fallback when the field is not yet configured. It must
// never emit a `[[PLACEHOLDER]]` token — those are a hard build-gate failure
// (scripts/check-legal.mjs). Unresolved required fields are reported separately
// through the registry's `missingFields`, so a draft can still render for
// internal review while publication stays blocked until the operator is decided.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {object} entity  snapshot from getLegalEntity()
 * @param {string} key     entity field key (e.g. "LEGAL_NAME")
 * @param {string} fallback neutral text to show when the field is UNRESOLVED
 */
export function ref(entity, key, fallback) {
  const v = entity[key];
  return v == null || v === "" ? fallback : v;
}
