// Read-only Super Admin "Support Mode".
//
// WHAT THIS IS: a framed, audited, auto-expiring, strictly READ-ONLY way for the
// Platform Owner to look at the product from one business's or one agent's
// perspective — to answer a support question — WITHOUT impersonating anyone.
//
// WHAT THIS IS NOT: it never mints a Firebase token for the viewed user, never
// touches their password or credentials, and never crosses into another tenant.
// The caller is always the authenticated Super Admin (their own Firebase token);
// a support session only records WHICH single tenant/agent they are currently
// viewing read-only, so every data read can be scoped and audited.
//
// Enforcement model (defence in depth):
//   • Minting requires Platform Owner + FRESH 2FA (not just an open session).
//   • The viewer reads through GET-only endpoints under requireAdmin — there is
//     no write path, so "read-only" holds by construction, not by convention.
//   • Sessions auto-expire after SUPPORT_TTL_MS and can be exited at any time.
//
// These helpers are PURE (no I/O) so they are unit-testable; the Firestore
// reads/writes live in app/api/superadmin/support/*.

// A support session lives at most 15 minutes.
export const SUPPORT_TTL_MS = 15 * 60 * 1000;

// Starting a session requires a 2FA step completed within this window — an old
// but still-open admin session is NOT enough to enter Support Mode.
export const SUPPORT_FRESH_2FA_MS = 10 * 60 * 1000;

export const SUPPORT_MODES = { BUSINESS: "business", AGENT: "agent" };

// The header the viewer sends to identify its active support session.
export const SUPPORT_HEADER = "x-support-session";

export function normalizeMode(raw) {
  const m = String(raw || "").toLowerCase().trim();
  return m === SUPPORT_MODES.BUSINESS || m === SUPPORT_MODES.AGENT ? m : null;
}

// Epoch ms from a Firestore timestamp / Date / ISO string, or null.
export function toMs(v) {
  if (!v) return null;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v?.toDate === "function") { try { return v.toDate().getTime(); } catch { return null; } }
  if (typeof v?.seconds === "number") return v.seconds * 1000;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

// Is this session still usable right now? (exists, not ended, not expired)
export function isSessionActive(session, now = Date.now()) {
  if (!session || session.endedAt) return false;
  const exp = toMs(session.expiresAt);
  return exp != null && exp > now;
}

// Milliseconds left before auto-expiry (never negative).
export function sessionRemainingMs(session, now = Date.now()) {
  const exp = toMs(session?.expiresAt);
  if (exp == null) return 0;
  return Math.max(0, exp - now);
}

// Mask an email for display/audit so a full address is never shown in a banner
// or log line unnecessarily (jane@x.com -> ja***@x.com).
export function maskEmail(email) {
  const e = String(email || "");
  return e.replace(/(.{2}).*(@.*)/, "$1***$2");
}
