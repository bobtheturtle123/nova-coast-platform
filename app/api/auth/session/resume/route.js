import { adminAuth } from "@/lib/firebase-admin";
import { NextResponse } from "next/server";

// Durable-session resume — trade a surviving HttpOnly cookie for a one-time
// custom token so the client can sign back in silently (see ../route.js and
// lib/sessionClient.js for the full design + Firebase caveats).

const SESSION_COOKIE = "__ky_sess";
const ORIGIN_COOKIE  = "__ky_orig";

const DAY            = 24 * 60 * 60 * 1000;
const MAX_SESSION_MS = 30 * DAY;
const SUPERADMIN_MS  = 8 * 60 * 60 * 1000;

function clearCookies(res) {
  const base = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 };
  res.cookies.set(SESSION_COOKIE, "", base);
  res.cookies.set(ORIGIN_COOKIE, "", base);
  return res;
}

export async function POST(req) {
  try {
    const sessionCookie = req.cookies.get(SESSION_COOKIE)?.value;
    if (!sessionCookie) return NextResponse.json({ ok: false }, { status: 200 });

    // checkRevoked=true enforces server-side revocation + expiration: a password
    // reset, deactivation, or forced sign-out that revoked the user's tokens
    // makes this throw, so the stale cookie can't resume.
    const decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
    const isSuper = decoded.role === "superadmin";

    // Absolute max-session cap from the origin cookie (not reset by resume). Fall
    // back to the session's auth_time if the origin cookie is somehow missing.
    const originRaw = req.cookies.get(ORIGIN_COOKIE)?.value;
    const origin = originRaw
      ? parseInt(originRaw, 10)
      : (decoded.auth_time ? decoded.auth_time * 1000 : Date.now());
    const cap = isSuper ? SUPERADMIN_MS : MAX_SESSION_MS;
    if (!Number.isFinite(origin) || Date.now() - origin > cap) {
      return clearCookies(NextResponse.json({ ok: false }, { status: 200 }));
    }

    // Custom claims (tenantId, role) are stored on the user record and are
    // re-attached automatically when the client signs in with this token.
    const token = await adminAuth.createCustomToken(decoded.uid);
    return NextResponse.json({ ok: true, token });
  } catch {
    // Invalid / revoked / expired cookie → silent fail; client falls back to login.
    return clearCookies(NextResponse.json({ ok: false }, { status: 200 }));
  }
}
