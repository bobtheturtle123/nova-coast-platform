import { adminAuth } from "@/lib/firebase-admin";
import { NextResponse } from "next/server";

// Durable-session resume layer (server half) — issue / clear the HttpOnly cookie.
//
// Stateless by design: no Firestore schema changes. Two first-party HttpOnly
// cookies carry everything we need:
//   __ky_sess  — a Firebase session cookie. Its lifetime IS the inactivity
//                window: we re-issue it on every sign-in / page load, so an
//                active user's window keeps sliding; after 7 idle days it
//                expires and the user must sign in again.
//   __ky_orig  — the original login epoch (ms). Set ONCE and preserved across
//                re-issues, so it caps the ABSOLUTE session length regardless
//                of activity. signInWithCustomToken would otherwise reset the
//                clock; this cookie is how we enforce the hard max.
//
// Firebase caveats this honors natively: ID tokens are fixed at 1h and auto-
// renew (not configurable to 15m); Firebase session cookies max out at 14 days,
// so our 7-day inactivity window fits, and the 30-day absolute max / 8-hour
// superadmin cap are enforced here via __ky_orig.

const SESSION_COOKIE = "__ky_sess";
const ORIGIN_COOKIE  = "__ky_orig";

const DAY            = 24 * 60 * 60 * 1000;
const INACTIVITY_MS  = 7 * DAY;              // sliding window (<= Firebase's 14d cap)
const MAX_SESSION_MS = 30 * DAY;             // absolute cap for normal users
const SUPERADMIN_MS  = 8 * 60 * 60 * 1000;   // 8h hard cap for super admins

function cookieOpts(maxAgeMs) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(maxAgeMs / 1000),
  };
}

export async function POST(req) {
  try {
    const { idToken } = await req.json();
    if (!idToken) return NextResponse.json({ ok: false }, { status: 400 });

    // checkRevoked=true so a revoked user (password reset / deactivation) can't
    // mint a fresh durable cookie.
    const decoded = await adminAuth.verifyIdToken(idToken, true);
    const isSuper = decoded.role === "superadmin";
    const sessionMs = isSuper ? SUPERADMIN_MS : INACTIVITY_MS;

    const sessionCookie = await adminAuth.createSessionCookie(idToken, { expiresIn: sessionMs });

    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, sessionCookie, cookieOpts(sessionMs));

    // Set the origin cookie only if it doesn't already exist, so re-issues never
    // extend the absolute cap.
    const existingOrigin = req.cookies.get(ORIGIN_COOKIE)?.value;
    if (!existingOrigin) {
      const originMax = isSuper ? SUPERADMIN_MS : MAX_SESSION_MS;
      res.cookies.set(ORIGIN_COOKIE, String(Date.now()), cookieOpts(originMax));
    }
    return res;
  } catch {
    // Fail-safe: never block a working sign-in because the cookie layer hiccuped.
    // The client-side Firebase session keeps the user signed in regardless.
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...cookieOpts(0), maxAge: 0 });
  res.cookies.set(ORIGIN_COOKIE, "", { ...cookieOpts(0), maxAge: 0 });
  return res;
}
