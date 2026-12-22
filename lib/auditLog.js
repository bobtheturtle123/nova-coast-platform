// Administrative audit log for the Super Admin portal.
//
// Records every privileged platform-admin action (config changes, tenant plan
// edits, exports, etc.) to the `_adminAudit` collection. Read-only consumers
// list entries for the audit viewer. Never throws into the caller — an audit
// write failure must not block or reverse the action it describes, but is
// surfaced via the returned {ok} flag so callers can note it.

import { adminDb } from "@/lib/firebase-admin";

export const AUDIT_COLLECTION = "_adminAudit";

// action: short machine slug, e.g. "cost_config.update", "tenant.plan_change",
//         "export.csv", "login.2fa_verified".
// Returns { ok, id } — never rejects.
export async function logAdminAction({ action, actor, target = null, details = null, req = null } = {}) {
  try {
    const entry = {
      action: String(action || "unknown").slice(0, 80),
      actorEmail: actor?.email || actor?.actorEmail || null,
      actorUid: actor?.uid || actor?.actorUid || null,
      target: target == null ? null : clampValue(target),
      details: details == null ? null : clampValue(details),
      ip: ipFromReq(req),
      userAgent: req ? String(req.headers?.get?.("user-agent") || "").slice(0, 300) : null,
      at: new Date(),
    };
    const ref = await adminDb.collection(AUDIT_COLLECTION).add(entry);
    return { ok: true, id: ref.id };
  } catch (e) {
    return { ok: false, error: e?.message || "audit write failed" };
  }
}

// List recent audit entries, newest first. Optional filters by actor email,
// action prefix and time window (ms epoch). Capped for safety.
export async function listAuditLogs({ limit = 100, startMs = null, endMs = null, action = null, actorEmail = null, actorUid = null } = {}) {
  try {
    let q = adminDb.collection(AUDIT_COLLECTION).orderBy("at", "desc");
    if (startMs != null) q = q.where("at", ">=", new Date(startMs));
    if (endMs != null) q = q.where("at", "<", new Date(endMs));
    q = q.limit(Math.min(500, Math.max(1, Number(limit) || 100)));
    const snap = await q.get();
    let rows = snap.docs.map((d) => {
      const x = d.data() || {};
      return {
        id: d.id,
        action: x.action || null,
        actorEmail: x.actorEmail || null,
        actorUid: x.actorUid || null,
        target: x.target ?? null,
        details: x.details ?? null,
        ip: x.ip || null,
        userAgent: x.userAgent || null,
        at: x.at?.toDate?.()?.toISOString?.() ?? null,
      };
    });
    // Apply the non-indexed filters in memory so we never require composite indexes.
    if (action) rows = rows.filter((r) => (r.action || "").startsWith(action));
    if (actorEmail) rows = rows.filter((r) => (r.actorEmail || "").toLowerCase() === String(actorEmail).toLowerCase());
    if (actorUid) rows = rows.filter((r) => (r.actorUid || "") === String(actorUid));
    return { ok: true, rows };
  } catch (e) {
    return { ok: false, error: e?.message || "audit read failed", rows: [] };
  }
}

function ipFromReq(req) {
  if (!req?.headers?.get) return null;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim().slice(0, 64);
  return (req.headers.get("x-real-ip") || "").slice(0, 64) || null;
}

function clampValue(v) {
  try {
    const json = JSON.stringify(v);
    if (json.length <= 4000) return v;
    return { truncated: true, preview: json.slice(0, 4000) };
  } catch {
    return { unserializable: true };
  }
}
