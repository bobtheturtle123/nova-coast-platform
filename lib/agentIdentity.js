// Agent portal identity model for the Super Admin "Agents · Client Portals"
// directory.
//
// PURE functions only — no I/O — so this module is fully unit-testable and safe
// to import anywhere (server, build, or test without credentials). The Firestore
// / Firebase-Auth reads that feed these functions live in the superadmin agents
// routes and reuse the classification helpers here.
//
// The central distinction this module encodes (and the counting rule the whole
// directory depends on):
//
//   • A real-estate "agent" is stored as a per-tenant customer record at
//     tenants/{tid}/agents/{agentId}, keyed by the agent's email. The SAME doc
//     collection holds genuine registered portal accounts, merely-invited
//     contacts, and plain customer records that were never invited at all.
//   • A record counts as a REGISTERED agent ONLY when a portal identity actually
//     exists (`hasAccount === true`, set exclusively on a real Firebase-Auth
//     sign-in). An invitation link (`accessToken`) is NOT an account. A manual
//     or booking-created customer record with neither is NOT an account.
//   • The same email is keyed identically in every tenant it has booked with, so
//     one person is ONE auth identity with MANY tenant associations. The
//     directory dedupes by normalized email — never by doc — so a multi-tenant
//     agent is one row, never duplicated, and the shared Firebase-Auth identity
//     is counted once.

// ── Portal status (derived from the agent doc's own fields) ────────────────────
export const PORTAL_STATUS = {
  REGISTERED:   "registered",    // hasAccount === true — a real Firebase-Auth identity exists
  INVITED:      "invited",       // accessToken minted by a booking, never signed in
  CONTACT_ONLY: "contact_only",  // a customer record, not a portal account
};

export const PORTAL_STATUS_LABELS = {
  [PORTAL_STATUS.REGISTERED]:   "Registered",
  [PORTAL_STATUS.INVITED]:      "Invited",
  [PORTAL_STATUS.CONTACT_ONLY]: "Contact only",
};

// Richer per-tenant customer status for the photographer dashboard (Part 5),
// where a registered account is further split by its live Firebase-Auth state.
export const CUSTOMER_PORTAL_STATUS = {
  CONTACT_ONLY: "contact_only",
  INVITED:      "invited",
  REGISTERED:   "registered",
  ACTIVE:       "active",
  INACTIVE:     "inactive",
  SUSPENDED:    "suspended",
};

export const CUSTOMER_PORTAL_STATUS_LABELS = {
  [CUSTOMER_PORTAL_STATUS.CONTACT_ONLY]: "Contact only",
  [CUSTOMER_PORTAL_STATUS.INVITED]:      "Invited",
  [CUSTOMER_PORTAL_STATUS.REGISTERED]:   "Registered",
  [CUSTOMER_PORTAL_STATUS.ACTIVE]:       "Active",
  [CUSTOMER_PORTAL_STATUS.INACTIVE]:     "Inactive",
  [CUSTOMER_PORTAL_STATUS.SUSPENDED]:    "Suspended",
};

// Default window (days) within which a registered agent counts as "active"
// (monthly-active) based on their last Firebase-Auth sign-in.
export const ACTIVE_WINDOW_DAYS = 30;

// ── Keying + normalization ─────────────────────────────────────────────────────
// Normalize an email the same way every write path does before keying.
export function normalizeEmail(email) {
  return String(email || "").toLowerCase().trim();
}

// The agent-doc id for an email. MUST match the keying used by the write paths
// (app/api/dashboard/agents PUT/POST and lib/sendAgentPortal) so a looked-up doc
// id is identical across tenants for the same person.
export function agentDocKey(email) {
  return Buffer.from(normalizeEmail(email)).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
}

// ── Portal-status classification ────────────────────────────────────────────────
// The single source of truth for "what is this agent doc?" Honors the counting
// rule: hasAccount===true ⇒ registered; else an accessToken ⇒ invited; else a
// plain contact record.
export function portalStatusOf(agentDoc) {
  if (!agentDoc) return PORTAL_STATUS.CONTACT_ONLY;
  if (agentDoc.hasAccount === true) return PORTAL_STATUS.REGISTERED;
  if (agentDoc.accessToken) return PORTAL_STATUS.INVITED;
  return PORTAL_STATUS.CONTACT_ONLY;
}

// Is this doc a genuine registered portal account? (The counting rule.)
export function isRegisteredAgent(agentDoc) {
  return portalStatusOf(agentDoc) === PORTAL_STATUS.REGISTERED;
}

// Is this doc a pending invitation (link minted, never signed in)?
export function isInvitedAgent(agentDoc) {
  return portalStatusOf(agentDoc) === PORTAL_STATUS.INVITED;
}

// Rank used to pick the strongest status across a person's tenant associations.
const STATUS_RANK = {
  [PORTAL_STATUS.CONTACT_ONLY]: 0,
  [PORTAL_STATUS.INVITED]:      1,
  [PORTAL_STATUS.REGISTERED]:   2,
};

// Return the stronger of two portal statuses (registered > invited > contact).
export function higherStatus(a, b) {
  return (STATUS_RANK[b] ?? 0) > (STATUS_RANK[a] ?? 0) ? b : a;
}

// ── Richer per-tenant customer status (Part 5) ──────────────────────────────────
// Overlays live Firebase-Auth state onto a registered account. `auth` is the
// enriched record for this email (or null): { disabled, lastLoginAtMs }.
// Non-registered docs keep their base status (contact-only / invited).
export function customerPortalStatus(agentDoc, auth, { now = Date.now(), activeWindowDays = ACTIVE_WINDOW_DAYS } = {}) {
  const base = portalStatusOf(agentDoc);
  if (base !== PORTAL_STATUS.REGISTERED) return base; // contact_only | invited
  if (auth && auth.disabled) return CUSTOMER_PORTAL_STATUS.SUSPENDED;
  const last = auth && auth.lastLoginAtMs ? auth.lastLoginAtMs : 0;
  if (last && now - last <= activeWindowDays * 24 * 60 * 60 * 1000) return CUSTOMER_PORTAL_STATUS.ACTIVE;
  if (last) return CUSTOMER_PORTAL_STATUS.INACTIVE;
  return CUSTOMER_PORTAL_STATUS.REGISTERED;
}

// ── Dedupe-by-email aggregation ─────────────────────────────────────────────────
// Collapse per-tenant agent docs into one identity row per normalized email.
//
// Input: an array of associations, each:
//   { email, tenantId, businessName, doc, bookingCount?, galleryCount?, createdAtMs? }
// where `doc` is the raw agent-doc data (used only for its own fields).
//
// Output: an array of identity rows:
//   { email, fullName, phone, brokerage, portalStatus, tenantAssociations[],
//     bookingCount, galleryCount, registeredAtMs }
// `portalStatus` is the strongest status across the person's tenants.
// Nothing here touches Firebase Auth — enrichment is layered on afterward.
export function mergeAgentIdentities(associations = []) {
  const byEmail = new Map();

  for (const a of associations) {
    const email = normalizeEmail(a.email);
    if (!email) continue;
    const doc = a.doc || {};
    const status = portalStatusOf(doc);
    const createdAtMs = a.createdAtMs ?? null;

    let row = byEmail.get(email);
    if (!row) {
      row = {
        email,
        fullName: "",
        phone: "",
        brokerage: "",
        portalStatus: PORTAL_STATUS.CONTACT_ONLY,
        tenantAssociations: [],
        bookingCount: 0,
        galleryCount: 0,
        registeredAtMs: null,
      };
      byEmail.set(email, row);
    }

    // Prefer the most complete profile fields seen across tenants.
    if (!row.fullName && (doc.name || doc.fullName)) row.fullName = doc.name || doc.fullName;
    if (!row.phone && doc.phone) row.phone = doc.phone;
    if (!row.brokerage && (doc.company || doc.brokerage)) row.brokerage = doc.company || doc.brokerage;

    row.portalStatus = higherStatus(row.portalStatus, status);

    const bookingCount = Number(a.bookingCount) || 0;
    const galleryCount = Number(a.galleryCount) || 0;
    row.bookingCount += bookingCount;
    row.galleryCount += galleryCount;

    // Earliest registration date across tenants.
    if (createdAtMs != null && isFinite(createdAtMs)) {
      if (row.registeredAtMs == null || createdAtMs < row.registeredAtMs) row.registeredAtMs = createdAtMs;
    }

    // Collapse multiple records for the same person in the SAME tenant into one
    // association (a tenant can hold duplicate customer docs — e.g. a mailto:
    // twin). This removes duplicate business labels when tenant ids match; the
    // strongest status wins and per-tenant counts are summed.
    const existing = row.tenantAssociations.find((t) => t.tenantId === a.tenantId);
    if (existing) {
      existing.portalStatus = higherStatus(existing.portalStatus, status);
      existing.bookingCount += bookingCount;
      existing.galleryCount += galleryCount;
      existing.invited = existing.invited || !!doc.accessToken || status === PORTAL_STATUS.INVITED;
      if (createdAtMs != null && isFinite(createdAtMs) && (existing.createdAtMs == null || createdAtMs < existing.createdAtMs)) {
        existing.createdAtMs = createdAtMs;
      }
      existing.recordCount = (existing.recordCount || 1) + 1;
    } else {
      row.tenantAssociations.push({
        tenantId: a.tenantId,
        businessName: a.businessName || null,
        portalStatus: status,
        bookingCount,
        galleryCount,
        invited: !!doc.accessToken || status === PORTAL_STATUS.INVITED,
        createdAtMs,
        recordCount: 1,
      });
    }
  }

  return [...byEmail.values()];
}

// ── Directory-level counting (the analytics counting rule) ──────────────────────
// Given merged identity rows, bucket them by portal status. A contact-only
// record is NEVER counted as a registered agent.
//   registered     — a portal identity exists (hasAccount somewhere)
//   invited        — invited somewhere but never registered
//   contactOnly    — neither
//   monthlyActive  — registered AND an auth lastLoginAtMs within the window
// `authByEmail` maps normalized email → { disabled, lastLoginAtMs } (optional).
export function countIdentities(rows = [], { authByEmail = {}, now = Date.now(), activeWindowDays = ACTIVE_WINDOW_DAYS } = {}) {
  let registered = 0, invited = 0, contactOnly = 0, monthlyActive = 0, suspended = 0;
  const windowMs = activeWindowDays * 24 * 60 * 60 * 1000;

  for (const r of rows) {
    if (r.portalStatus === PORTAL_STATUS.REGISTERED) {
      registered += 1;
      const auth = authByEmail[r.email];
      if (auth && auth.disabled) suspended += 1;
      if (auth && auth.lastLoginAtMs && now - auth.lastLoginAtMs <= windowMs) monthlyActive += 1;
    } else if (r.portalStatus === PORTAL_STATUS.INVITED) {
      invited += 1;
    } else {
      contactOnly += 1;
    }
  }

  return { total: rows.length, registered, invited, contactOnly, monthlyActive, suspended };
}
