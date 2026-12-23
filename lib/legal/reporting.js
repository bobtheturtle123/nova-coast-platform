// lib/legal/reporting.js
// ─────────────────────────────────────────────────────────────────────────────
// Reactive content-safety reporting, incident records, preservation, and
// admin-action audit. REACTIVE model (owner decision 2026-12-23): there is NO
// proactive scanning here — this is the path for a human to report a concern and
// for staff to act on it, with a durable audit trail.
//
// DESIGN
//   • No-login, text-only intake. We never download, fetch, store, or forward
//     the reported material; a report carries only a locator (URL/listing ref)
//     and a description. This keeps suspected illegal material out of our
//     systems while preserving the ability to investigate.
//   • Immutable incident records (append-only). Admin actions are a separate
//     append-only audit log referencing the incident — we never mutate history.
//   • Legally-required reporting & preservation is represented as explicit
//     record fields/flags (e.g. preservationHold), not automated transmission.
//     Actual reports to authorities (e.g. NCMEC) are performed by trained staff
//     through the proper channel; this module records that they are required and
//     tracks that they happened. It never sends anything on its own.
//
// Import-safe: firebase-admin is lazy-loaded; db is injectable for tests.
// ─────────────────────────────────────────────────────────────────────────────

export const REPORT_REASONS = Object.freeze([
  "prohibited-content", // pornography / sexually explicit
  "nonconsensual-intimate-image", // NCII removal request
  "csam", // suspected sexual exploitation of a minor — highest severity
  "copyright", // DMCA-style claim
  "other-abuse",
]);

// Reasons that require legal preservation + staff escalation to authorities.
const ESCALATE = new Set(["csam"]);
const PRESERVE = new Set(["csam", "nonconsensual-intimate-image"]);

export const ADMIN_ACTIONS = Object.freeze([
  "restrict", // limit sharing / disable links
  "remove", // take content down
  "suspend", // suspend account
  "terminate", // terminate account
  "preserve", // place/renew a legal preservation hold
  "report-authority", // record that a required report to an authority was made
  "dismiss", // no action warranted
]);

function clamp(s, n) {
  return typeof s === "string" ? s.trim().slice(0, n) : "";
}

/**
 * Validate + sanitize an incoming report. Text-only. Returns { report } or
 * { error }. Never dereferences the locator.
 */
export function normalizeReport(input = {}) {
  const reason = input.reason;
  if (!REPORT_REASONS.includes(reason)) return { error: "invalid-reason" };

  const locator = clamp(input.locator, 2000); // a URL or listing reference, as text
  const description = clamp(input.description, 5000);
  if (!locator && !description) return { error: "empty" };

  // Optional reporter contact — never required (anyone may report anonymously).
  const reporterContact = clamp(input.reporterContact, 320) || null;

  // NCII removal requests may include an attestation; we store the text only.
  const attestation = clamp(input.attestation, 2000) || null;

  return { report: { reason, locator, description, reporterContact, attestation } };
}

/**
 * Build an immutable incident record (pure). Sets severity, preservation hold,
 * and escalation flags from the reason. Does NOT transmit anything.
 */
export function buildIncident(report, { ip, userAgent, now = Date.now(), target } = {}) {
  const escalate = ESCALATE.has(report.reason);
  return {
    reason: report.reason,
    locator: report.locator,
    description: report.description,
    reporterContact: report.reporterContact || null,
    attestation: report.attestation || null,
    // Best-effort target identification, if the intake could resolve it.
    target: target ? { tenantId: target.tenantId || null, listingId: target.listingId || null } : null,
    severity: escalate ? "critical" : report.reason === "nonconsensual-intimate-image" ? "high" : "normal",
    status: "received",
    preservationHold: PRESERVE.has(report.reason),
    requiresAuthorityReport: escalate, // staff must report through the proper channel
    ip: ip || null,
    userAgent: typeof userAgent === "string" ? userAgent.slice(0, 400) : null,
    createdAt: new Date(now),
    immutable: true,
  };
}

/**
 * Append-only write of an incident. Stored at platform level
 * (legalIncidents/{autoId}) because reporters often have no tenant context.
 * Lazy db; injectable.
 */
export async function recordReport({ input, ip, userAgent, target, now = Date.now(), db } = {}) {
  const norm = normalizeReport(input);
  if (norm.error) return { ok: false, reason: norm.error };

  let database = db;
  if (!database) {
    const mod = await import("@/lib/firebase-admin");
    database = mod.adminDb;
  }
  const incident = buildIncident(norm.report, { ip, userAgent, now, target });
  const ref = await database.collection("legalIncidents").add(incident);
  return { ok: true, id: ref.id, incident };
}

/**
 * Build an append-only admin action audit entry (pure). The caller supplies the
 * authenticated actor; this never checks auth itself (the route does).
 */
export function buildAdminAction({ actorId, actorEmail, incidentId, action, note, now = Date.now() }) {
  if (!ADMIN_ACTIONS.includes(action)) return { error: "invalid-action" };
  if (!incidentId) return { error: "missing-incident" };
  if (!actorId) return { error: "missing-actor" };
  return {
    entry: {
      incidentId,
      action,
      actorId,
      actorEmail: actorEmail || null,
      note: clamp(note, 2000) || null,
      at: new Date(now),
      immutable: true,
    },
  };
}

/**
 * Append-only write of an admin action against an incident, plus a status stamp
 * on the incident (the only mutation allowed on an incident: its current status
 * pointer — the action log remains the immutable source of truth). Lazy db.
 */
export async function recordAdminAction({ actorId, actorEmail, incidentId, action, note, now = Date.now(), db } = {}) {
  const built = buildAdminAction({ actorId, actorEmail, incidentId, action, note, now });
  if (built.error) return { ok: false, reason: built.error };

  let database = db;
  if (!database) {
    const mod = await import("@/lib/firebase-admin");
    database = mod.adminDb;
  }
  const incidentRef = database.collection("legalIncidents").doc(incidentId);
  await incidentRef.collection("actions").add(built.entry);

  // Map action → current status pointer (history preserved in the action log).
  const statusFor = {
    restrict: "action-taken",
    remove: "action-taken",
    suspend: "action-taken",
    terminate: "action-taken",
    preserve: "preserved",
    "report-authority": "reported",
    dismiss: "dismissed",
  };
  await incidentRef.set({ status: statusFor[action] || "action-taken", updatedAt: new Date(now) }, { merge: true });
  return { ok: true, entry: built.entry };
}
