"use client";

import { signInWithCustomToken } from "firebase/auth";
import { auth } from "@/lib/firebase";

// Durable-session resume layer (client half).
//
// KyoriaOS authenticates purely client-side with Firebase, whose session lives
// in browser storage (IndexedDB/localStorage). Safari/iOS ITP purges that
// script-writable storage after ~7 idle days, which silently signs the user
// out — the "have to sign in every time" complaint. This layer adds a durable,
// server-set HttpOnly cookie (immune to the storage purge) that can be traded
// for a one-time custom token to sign the user back in transparently.
//
// It is ADDITIVE and ON by default. It can be disabled as an explicit
// kill-switch by setting the build-time flag NEXT_PUBLIC_SESSION_RESUME === "0".
// When off, every function is a no-op and behavior is exactly as before. Every
// path fails safe: any error falls back to today's behavior (client-side
// session / redirect to login), so this can never lock anyone out — which is
// why it's safe to default on.
export const SESSION_RESUME_ENABLED = process.env.NEXT_PUBLIC_SESSION_RESUME !== "0";

// Hand the server a fresh ID token so it can (re)issue the durable HttpOnly
// session cookie. Rolling this on every sign-in and every full page load keeps
// the 7-day inactivity window sliding forward for active users.
export async function syncServerSession(user) {
  if (!SESSION_RESUME_ENABLED || !user) return;
  try {
    const idToken = await user.getIdToken();
    await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
  } catch {
    /* non-fatal — the client-side Firebase session still works on its own */
  }
}

// Clear the durable server cookie on an explicit sign-out.
export async function clearServerSession() {
  if (!SESSION_RESUME_ENABLED) return;
  try {
    await fetch("/api/auth/session", { method: "DELETE" });
  } catch {
    /* non-fatal */
  }
}

// On a cold load where client storage was purged but the HttpOnly cookie
// survived, trade the cookie for a one-time custom token and sign back in
// silently. Returns true if a resume sign-in was initiated (onAuthStateChanged
// will then re-fire with the signed-in user). Returns false on any failure so
// the caller falls through to the normal login redirect.
export async function tryResumeSession() {
  if (!SESSION_RESUME_ENABLED) return false;
  try {
    const res = await fetch("/api/auth/session/resume", { method: "POST" });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    if (!data?.token) return false;
    await signInWithCustomToken(auth, data.token);
    return true;
  } catch {
    return false;
  }
}
