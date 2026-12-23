// Batched Firebase-Auth enrichment for the Super Admin directories.
//
// Given a set of emails, resolve the live Firebase-Auth truth for each: whether
// a real auth identity exists, its verified/disabled state, and last-sign-in /
// creation timestamps. Used to turn stored agent/team/customer records into an
// accurate "registered account" view WITHOUT trusting a stored flag alone.
//
// Guarantees:
//   • Reads only — never creates, updates, or deletes an auth user.
//   • Returns ONLY non-secret metadata. Never a password, hash, custom token,
//     refresh token, provider secret, or any credential.
//   • Never throws — a lookup failure yields partial/empty enrichment so the
//     directory still renders.
//   • Batched to Firebase's 100-identifier-per-call limit over the given emails.

import { adminAuth } from "@/lib/firebase-admin";

const toMs = (v) => {
  if (!v) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
};

// Returns a map: normalizedEmail -> {
//   exists, uid, emailVerified, disabled,
//   lastLoginAtMs, lastRefreshAtMs, creationAtMs
// }. Emails with no auth user are simply absent from the map.
export async function enrichAuthByEmail(emails = []) {
  const unique = [...new Set(
    emails.map((e) => String(e || "").toLowerCase().trim()).filter(Boolean),
  )];
  const out = {};

  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100).map((email) => ({ email }));
    if (!batch.length) continue;
    try {
      const res = await adminAuth.getUsers(batch);
      for (const u of res.users) {
        const email = String(u.email || "").toLowerCase().trim();
        if (!email) continue;
        const md = u.metadata || {};
        out[email] = {
          exists: true,
          uid: u.uid,
          emailVerified: !!u.emailVerified,
          disabled: !!u.disabled,
          lastLoginAtMs: toMs(md.lastSignInTime),
          lastRefreshAtMs: toMs(md.lastRefreshTime),
          creationAtMs: toMs(md.creationTime),
        };
      }
    } catch {
      // Partial enrichment is acceptable; keep going with the next batch.
    }
  }

  return out;
}
