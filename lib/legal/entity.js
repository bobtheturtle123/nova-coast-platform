// lib/legal/entity.js
// ─────────────────────────────────────────────────────────────────────────────
// Single, configurable source of legal-entity / operator identity for KyoriaOS.
//
// WHY THIS EXISTS
// The final legal operator of KyoriaOS is UNDECIDED (owner note, 23 Dec 2026).
// The existing company is Ricky Ryan Photography LLC, which owns Nova Coast
// Media — but that is the *existing* business, not a confirmed KyoriaOS operator.
// Every legal document, notice, DMCA/abuse/privacy contact and copyright line
// must read its identity from HERE so the operator can be decided later by
// setting environment variables ONCE, with no code change and no scattered
// hardcoded "Rick Ryan Photography LLC" strings to hunt down.
//
// RESOLUTION MODEL
// Each field resolves from an environment variable (see RELEASE-CHECKLIST.md).
// If the env var is absent, the field is UNRESOLVED — represented by `null`.
// The build gate (scripts/check-legal.mjs) treats an UNRESOLVED field that a
// *published* legal document depends on as a hard failure, so we can never ship
// a public policy that names a non-existent operator or a blank address.
//
// NOTHING here is secret. These are public-facing identity facts intended for
// legal documents. Do not put API keys, tokens or private owner notes in here.
// ─────────────────────────────────────────────────────────────────────────────

/** Sentinel returned for any field with no configured value. */
export const UNRESOLVED = null;

/**
 * Reference only — the existing business identity, provided so the owner can
 * choose to point the operator fields at it by setting the matching env vars.
 * This is NOT automatically applied as the KyoriaOS operator, because the
 * operator decision is deliberately deferred. Treat as documentation.
 */
export const EXISTING_BUSINESS_REFERENCE = Object.freeze({
  name: "Ricky Ryan Photography LLC",
  owns: "Nova Coast Media",
  note: "Existing company. NOT confirmed as the KyoriaOS legal operator.",
});

// Field key → environment variable name. Mirrors RELEASE-CHECKLIST.md exactly.
const FIELD_ENV = Object.freeze({
  LEGAL_NAME: "LEGAL_NAME",
  ADDRESS: "LEGAL_ADDRESS",
  REGIONS: "LEGAL_REGIONS",
  VERSION: "LEGAL_VERSION",
  DATE: "LEGAL_EFFECTIVE_DATE",

  LEGAL_EMAIL: "LEGAL_EMAIL",
  PRIVACY_EMAIL: "LEGAL_PRIVACY_EMAIL",
  SECURITY_EMAIL: "LEGAL_SECURITY_EMAIL",
  ABUSE_EMAIL: "LEGAL_ABUSE_EMAIL",
  SUPPORT_EMAIL: "LEGAL_SUPPORT_EMAIL",
  SAFETY_EMAIL: "LEGAL_SAFETY_EMAIL",

  // Registered copyright / DMCA designated agent (17 U.S.C. 512(c)).
  AGENT_NAME: "LEGAL_AGENT_NAME",
  AGENT_EMAIL: "LEGAL_AGENT_EMAIL",
  AGENT_ADDRESS: "LEGAL_AGENT_ADDRESS",
  AGENT_PHONE: "LEGAL_AGENT_PHONE",

  // Narrative schedules / disclosures referenced by the policies.
  DATA_MAP: "LEGAL_DATA_MAP",
  DATA_CHOICES: "LEGAL_DATA_CHOICES",
  RIGHTS_METHODS: "LEGAL_RIGHTS_METHODS",
  RETENTION_SCHEDULE: "LEGAL_RETENTION_SCHEDULE",
  PROCESSING_SCHEDULE: "LEGAL_PROCESSING_SCHEDULE",
  SECURITY_SCHEDULE: "LEGAL_SECURITY_SCHEDULE",
  CROSS_SITE: "LEGAL_CROSS_SITE",
  COOKIE_REGISTER: "LEGAL_COOKIE_REGISTER",
  DNT_RESPONSE: "LEGAL_DNT_RESPONSE",

  // Trust & safety processing / reporting.
  SAFETY_PROCESSING: "LEGAL_SAFETY_PROCESSING",
  REPORT_URL: "LEGAL_REPORT_URL",
});

/** All legal-entity field keys, in checklist order. */
export const FIELD_KEYS = Object.freeze(Object.keys(FIELD_ENV));

function readField(key) {
  const envName = FIELD_ENV[key];
  if (!envName) return UNRESOLVED;
  const raw = process.env[envName];
  if (raw == null) return UNRESOLVED;
  const trimmed = String(raw).trim();
  return trimmed.length ? trimmed : UNRESOLVED;
}

/**
 * Resolve a single legal-entity field. Returns the configured string or
 * UNRESOLVED (null). Never throws.
 */
export function field(key) {
  return readField(key);
}

/** True if the field has a non-empty configured value. */
export function isResolved(key) {
  return readField(key) !== UNRESOLVED;
}

/**
 * Snapshot every field. `{ LEGAL_NAME: "…"|null, ... }`. Pure read of env.
 */
export function getLegalEntity() {
  const out = {};
  for (const key of FIELD_KEYS) out[key] = readField(key);
  return out;
}

/**
 * List the field keys that are still UNRESOLVED. The build gate uses the subset
 * of these that published documents actually depend on. An empty array means
 * every legal-entity field is configured.
 */
export function unresolvedFields() {
  return FIELD_KEYS.filter((k) => !isResolved(k));
}

/**
 * Operator readiness summary for diagnostics / the verification report.
 * `operatorDecided` is true only once LEGAL_NAME is configured.
 */
export function entityStatus() {
  const entity = getLegalEntity();
  const unresolved = FIELD_KEYS.filter((k) => entity[k] === UNRESOLVED);
  return {
    operatorDecided: entity.LEGAL_NAME !== UNRESOLVED,
    resolvedCount: FIELD_KEYS.length - unresolved.length,
    totalCount: FIELD_KEYS.length,
    unresolved,
  };
}

/**
 * Display helper for UI/footers: the operator legal name when configured, else
 * a neutral product-only label. NEVER invents an operator. Used so the footer
 * stops hardcoding a specific company before the operator is decided.
 */
export function operatorLine() {
  const name = readField("LEGAL_NAME");
  const year = new Date().getFullYear();
  return name ? `© ${year} ${name}` : `© ${year} KyoriaOS`;
}
