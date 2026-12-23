import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { ROLES, effectiveCaps } from "@/lib/adminRoles";

export const ADMINS_COLLECTION = "_platformAdmins";
export const INVITES_COLLECTION = "_adminInvites";

// UID allowlist from env: SUPERADMIN_UIDS=uid1,uid2
// When set, BOTH the role claim AND the UID must match — claim alone is not enough.
// This means a leaked/forged claim still can't pass if the UID doesn't match the list.
function getAllowedUids() {
  const raw = process.env.SUPERADMIN_UIDS || "";
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

// Owner/super-admin email allowlist. These accounts are super-admins by email,
// without needing the role claim set — so the owner always has access.
const BUILTIN_SUPERADMIN_EMAILS = ["complexdesign123@gmail.com"];
function getAllowedEmails() {
  const raw = process.env.SUPERADMIN_EMAILS || "";
  return [...BUILTIN_SUPERADMIN_EMAILS, ...raw.split(",").map((s) => s.trim())]
    .map((s) => s.toLowerCase()).filter(Boolean);
}
function emailAllowed(decoded) {
  return !!decoded?.email && getAllowedEmails().includes(String(decoded.email).toLowerCase());
}

export async function isSuperAdmin(req) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return false;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (emailAllowed(decoded)) return true;
    if (decoded.role !== "superadmin") return false;
    const uids = getAllowedUids();
    if (uids.length > 0 && !uids.includes(decoded.uid)) return false;
    return true;
  } catch { return false; }
}

// Returns decoded token or null. Use when you need the UID after auth.
export async function getSuperAdminCtx(req) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (emailAllowed(decoded)) return decoded;
    if (decoded.role !== "superadmin") return null;
    const uids = getAllowedUids();
    if (uids.length > 0 && !uids.includes(decoded.uid)) return null;
    return decoded;
  } catch { return null; }
}

// Verify the Firebase ID token and return the decoded token (or null). Does NOT
// apply any allowlist — authority is decided by resolveAdmin. Used for the 2FA
// session check, which must work for owner AND managed (invited) admins alike.
async function decodeToken(req) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return null;
  try { return await adminAuth.verifyIdToken(token); }
  catch { return null; }
}

// True when the caller has a CURRENT 2-step verification session (completed the
// email one-time-code step within the validity window). Keyed on the Firebase
// uid, so it works for every administrator tier. This is a SECOND factor only —
// it never by itself grants access; requireAdmin gates the admin identity and
// capability separately before and after this check.
export async function isSuperAdminVerified(req) {
  const decoded = await decodeToken(req);
  if (!decoded?.uid) return false;
  try {
    const snap = await adminDb.collection("superadminMfa").doc(decoded.uid).get();
    const until = snap.data()?.verifiedUntil;
    const ms = until?.toMillis ? until.toMillis() : (until ? new Date(until).getTime() : 0);
    return ms > Date.now();
  } catch { return false; }
}

// True when the caller COMPLETED the 2-step email verification very recently
// (within maxAgeMs). This is strictly stronger than isSuperAdminVerified, which
// only checks the session window is still open. Destructive, irreversible
// actions (permanent purge) require a FRESH second factor so an old open session
// can never authorize them. Reads `verifiedAt` stamped by the 2fa/verify route.
export async function isFreshlyVerified(req, maxAgeMs = 10 * 60 * 1000) {
  const decoded = await decodeToken(req);
  if (!decoded?.uid) return false;
  try {
    const snap = await adminDb.collection("superadminMfa").doc(decoded.uid).get();
    const at = snap.data()?.verifiedAt;
    const ms = at?.toMillis ? at.toMillis() : (at ? new Date(at).getTime() : 0);
    if (!ms || !isFinite(ms)) return false;
    return Date.now() - ms <= maxAgeMs;
  } catch { return false; }
}

// ───────────────────────────── Role-based access ─────────────────────────────

// True when the decoded token belongs to the Platform Owner tier — the built-in
// email, an env SUPERADMIN_EMAILS entry, or a role-claim account whose UID is in
// SUPERADMIN_UIDS. These accounts keep unrestricted access with zero stored data
// (back-compat with the pre-RBAC model).
function isOwnerDecoded(decoded) {
  if (!decoded) return false;
  if (emailAllowed(decoded)) return true;
  if (decoded.role === "superadmin") {
    const uids = getAllowedUids();
    if (uids.length > 0 && uids.includes(decoded.uid)) return true;
  }
  return false;
}

// Public helper: is this email an owner-tier account? Used by admin-management
// routes to refuse modifying/suspending the owner.
export function isOwnerEmail(email) {
  if (!email) return false;
  return getAllowedEmails().includes(String(email).toLowerCase());
}

// If a pending, unexpired invite matches this authenticated email and no admin
// doc exists yet, bind it to the UID (create the admin) and mark it accepted.
// Identity-bound: authority comes from the Firebase-verified email, not a link.
async function materializeInvite(decoded) {
  const email = String(decoded?.email || "").toLowerCase();
  if (!email) return null;
  try {
    const snap = await adminDb.collection(INVITES_COLLECTION)
      .where("email", "==", email)
      .where("status", "==", "pending")
      .limit(5)
      .get();
    if (snap.empty) return null;

    // Pick the most recent non-expired invite.
    const now = Date.now();
    const valid = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((x) => !x.expiresAt || new Date(x.expiresAt).getTime() > now)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    if (!valid.length) return null;
    const inv = valid[0];

    const adminRef = adminDb.collection(ADMINS_COLLECTION).doc(decoded.uid);
    const nowIso = new Date().toISOString();
    const adminDoc = {
      uid:              decoded.uid,
      email,
      displayName:      decoded.name || null,
      role:             inv.role,
      status:           "active",
      customPermissions: inv.customPermissions || {},
      invitedByUid:     inv.createdByUid || null,
      invitedByEmail:   inv.createdByEmail || null,
      invitedAt:        inv.createdAt || null,
      acceptedAt:       nowIso,
      lastActiveAt:     nowIso,
      updatedAt:        nowIso,
    };
    await adminRef.set(adminDoc, { merge: true });
    await adminDb.collection(INVITES_COLLECTION).doc(inv.id)
      .set({ status: "accepted", acceptedAt: nowIso, acceptedUid: decoded.uid }, { merge: true });
    return adminDoc;
  } catch {
    return null;
  }
}

// Resolve the caller to an administrator context (or null). NEVER trust a
// client-supplied role — the role comes from the owner allowlist or the
// server-stored _platformAdmins doc only.
// Returns: { uid, email, role, status, caps:Set, can(cap), isOwner } | null
export async function resolveAdmin(req) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return null;
  let decoded;
  try { decoded = await adminAuth.verifyIdToken(token); }
  catch { return null; }

  // Owner tier — full, unconditional.
  if (isOwnerDecoded(decoded)) {
    const caps = effectiveCaps(ROLES.OWNER, {});
    return {
      uid: decoded.uid,
      email: decoded.email || null,
      role: ROLES.OWNER,
      status: "active",
      caps,
      can: (cap) => caps.has(cap),
      isOwner: true,
    };
  }

  // Managed admin — read the stored doc (materializing a pending invite first).
  try {
    let data = null;
    const ref = adminDb.collection(ADMINS_COLLECTION).doc(decoded.uid);
    const snap = await ref.get();
    if (snap.exists) {
      data = snap.data();
    } else {
      data = await materializeInvite(decoded);
    }
    if (!data) return null;
    if (data.status !== "active") {
      // Suspended/revoked admins resolve but are marked non-active so callers
      // can return a precise 403 rather than a generic 401.
      const caps = new Set();
      return { uid: decoded.uid, email: data.email || decoded.email || null, role: data.role, status: data.status || "suspended", caps, can: () => false, isOwner: false };
    }

    const caps = effectiveCaps(data.role, data.customPermissions || {});

    // Best-effort last-active stamp (throttled to avoid a write per request).
    const lastMs = data.lastActiveAt ? new Date(data.lastActiveAt).getTime() : 0;
    if (Date.now() - lastMs > 5 * 60 * 1000) {
      try { await ref.set({ lastActiveAt: new Date().toISOString() }, { merge: true }); } catch {}
    }

    return {
      uid: decoded.uid,
      email: data.email || decoded.email || null,
      role: data.role,
      status: "active",
      caps,
      can: (cap) => caps.has(cap),
      isOwner: false,
    };
  } catch {
    return null;
  }
}

// Central enforcement for every superadmin endpoint. Returns:
//   { ok:true, admin } on success, or
//   { ok:false, response } with a ready-to-return error Response.
// Order: authenticated admin → active status → 2FA (when required) → capability.
export async function requireAdmin(req, cap, { require2fa = true } = {}) {
  const admin = await resolveAdmin(req);
  if (!admin) {
    return { ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (admin.status !== "active") {
    return { ok: false, response: Response.json({ error: "Your administrator access has been suspended." }, { status: 403 }) };
  }
  if (require2fa && !(await isSuperAdminVerified(req))) {
    return { ok: false, response: Response.json({ error: "Two-step verification required." }, { status: 401 }) };
  }
  if (cap && !admin.can(cap)) {
    return { ok: false, response: Response.json({ error: "Forbidden", need: cap }, { status: 403 }) };
  }
  return { ok: true, admin };
}
