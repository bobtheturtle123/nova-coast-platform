"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createUserWithEmailAndPassword, signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { exitDemo } from "@/lib/demoData";

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    ownerName: "",
    businessName: "",
    email: "",
    phone: "",
    password: "",
    confirm: "",
    accessCode: "",
  });
  const [smsConsent,  setSmsConsent]  = useState(false);
  const [legalConsent, setLegalConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error,       setError]       = useState("");
  const [loading,     setLoading]     = useState(false);
  const [showCode,    setShowCode]    = useState(false);

  // SECURITY: arriving at the signup page must end any existing session. On a
  // shared device this prevents a new person from inheriting whoever was last
  // signed in (e.g. if their signup later errors out and never replaces the session).
  useEffect(() => {
    signOut(auth).catch(() => {});
  }, []);

  // Persist a promo code (e.g. DEMO50 from the demo CTA) so it can be applied at
  // checkout on the plan page.
  useEffect(() => {
    try {
      const promo = new URLSearchParams(window.location.search).get("promo");
      // Session-scoped: only carries over for this signup flow (e.g. coming from
      // the demo CTA). A normal "Get Started" with no ?promo never applies one.
      if (promo) window.sessionStorage.setItem("ky_promo", promo);
    } catch {}
  }, []);

  function set(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  function formatPhone(raw) {
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 4)  return digits;
    if (digits.length < 7)  return `(${digits.slice(0,3)}) ${digits.slice(3)}`;
    return `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6,10)}`;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    const errs = {};
    const phoneDigits = form.phone.replace(/\D/g, "").length;
    if (phoneDigits > 0 && phoneDigits < 10) errs.phone = "Enter a valid 10-digit phone number";
    if (phoneDigits >= 10 && !smsConsent)    errs.smsConsent = "Please check the SMS consent box to continue.";
    if (!legalConsent)                       errs.legalConsent = "Please accept the Terms and policies to continue.";
    if (Object.keys(errs).length > 0) { setFieldErrors(errs); return; }
    setFieldErrors({});

    if (form.password !== form.confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (form.password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setLoading(true);
    try {
      // 0. Ensure no prior session lingers (shared-device safety) before we create
      //    the new account. If anything below throws, the user is NOT left signed
      //    in as whoever was here before. Also clear any demo flag so a new signup
      //    never inherits view-only demo mode from an earlier /demo visit.
      exitDemo();
      if (auth.currentUser) await signOut(auth).catch(() => {});

      // 1. Create Firebase Auth user
      const cred = await createUserWithEmailAndPassword(auth, form.email, form.password);
      const idToken = await cred.user.getIdToken();

      // 2. Call server to create tenant + set custom claims. The server identifies
      //    the account from this verified ID token (not from values in the body),
      //    so the caller can't provision a tenant for some other uid/email.
      // credentials:"include" is required so the referral cookie set by /ref/[code] is sent
      const res = await fetch("/api/tenants/register", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          ownerName:    form.ownerName.trim() || undefined,
          businessName: form.businessName,
          phone:        form.phone || undefined,
          accessCode:   form.accessCode.trim() || undefined,
          acceptedLegal: legalConsent,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Registration failed");
      }

      // 3. Force token refresh to pick up new claims
      await cred.user.getIdToken(true);

      // 4. Go to plan selection before onboarding
      router.push("/auth/plan");
    } catch (err) {
      // If the server step failed AFTER the Firebase user was created, don't leave
      // a half-provisioned account signed in — and never leave a stale prior session.
      await signOut(auth).catch(() => {});
      if (err.code === "auth/email-already-in-use") {
        setError("An account with this email already exists. Try signing in instead.");
      } else if (err.code === "auth/too-many-requests") {
        setError("Too many attempts from this device. Please wait a few minutes and try again, or reset your password.");
      } else if (err.code === "auth/weak-password") {
        setError("Password must be at least 6 characters.");
      } else {
        setError(err.message || "Something went wrong. Please try again.");
      }
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-cream flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src="/kyoriaos-logo.png" alt="KyoriaOS" className="h-12 w-auto object-contain mx-auto" />
          <p className="text-gray-500 text-sm mt-2">Create your account</p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-8 shadow-sm">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-xl mb-6">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-medium text-gray-700 uppercase tracking-wide mb-1.5">
                Your Name
              </label>
              <input
                type="text"
                value={form.ownerName}
                onChange={set("ownerName")}
                required
                className="input-field w-full"
                placeholder="Jane Smith"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 uppercase tracking-wide mb-1.5">
                Business Name
              </label>
              <input
                type="text"
                value={form.businessName}
                onChange={set("businessName")}
                required
                className="input-field w-full"
                placeholder="Your Business Name"
              />
              <p className="text-xs text-gray-400 mt-1">This becomes your booking URL.</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 uppercase tracking-wide mb-1.5">
                Email
              </label>
              <input
                type="email"
                value={form.email}
                onChange={set("email")}
                required
                className="input-field w-full"
                placeholder="you@yourcompany.com"
              />
            </div>
            {/* Phone — optional, triggers SMS consent when filled */}
            <div>
              <label className="block text-xs font-medium text-gray-700 uppercase tracking-wide mb-1.5">
                Phone <span className="text-gray-400 font-normal normal-case">(optional)</span>
              </label>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: formatPhone(e.target.value) }))}
                className={`input-field w-full ${fieldErrors.phone ? "border-red-300" : ""}`}
                placeholder="(619) 555-0100"
              />
              {fieldErrors.phone && <p className="text-xs text-red-500 mt-1">{fieldErrors.phone}</p>}
            </div>

            {/* SMS consent — always visible per Twilio compliance */}
            <div className="space-y-1">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={smsConsent}
                  onChange={(e) => {
                    setSmsConsent(e.target.checked);
                    if (e.target.checked) setFieldErrors((err) => { const n = { ...err }; delete n.smsConsent; return n; });
                  }}
                  className="mt-0.5 flex-shrink-0 w-4 h-4 rounded border-gray-300 text-[#3486cf] focus:ring-navy"
                />
                <span className="text-sm text-gray-600">
                  I agree to receive SMS text messages from KyoriaOS related to bookings, appointment reminders, and media delivery notifications.
                </span>
              </label>
              <p className="text-xs text-gray-400 ml-7">
                Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for assistance.
              </p>
              {fieldErrors.smsConsent && (
                <p className="text-xs text-red-500 ml-7">{fieldErrors.smsConsent}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 uppercase tracking-wide mb-1.5">
                Password
              </label>
              <input
                type="password"
                value={form.password}
                onChange={set("password")}
                required
                minLength={8}
                className="input-field w-full"
                placeholder="Min. 8 characters"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 uppercase tracking-wide mb-1.5">
                Confirm Password
              </label>
              <input
                type="password"
                value={form.confirm}
                onChange={set("confirm")}
                required
                className="input-field w-full"
                placeholder="••••••••"
              />
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                className="text-xs text-gray-400 hover:text-gray-600 transition-colors"
              >
                {showCode ? "▾ Hide access code" : "▸ Have an access code?"}
              </button>
              {showCode && (
                <input
                  type="text"
                  value={form.accessCode}
                  onChange={set("accessCode")}
                  className="input-field w-full mt-2"
                  placeholder="Enter your access code"
                  autoComplete="off"
                />
              )}
            </div>

            {/* Legal acceptance — required. Records versioned acceptance evidence. */}
            <div className="space-y-1">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={legalConsent}
                  onChange={(e) => {
                    setLegalConsent(e.target.checked);
                    if (e.target.checked) setFieldErrors((err) => { const n = { ...err }; delete n.legalConsent; return n; });
                  }}
                  className="mt-0.5 flex-shrink-0 w-4 h-4 rounded border-gray-300 text-[#3486cf] focus:ring-navy"
                />
                <span className="text-sm text-gray-600">
                  I agree to the{" "}
                  <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-[#3486cf] hover:underline">Terms of Service</a>,{" "}
                  <a href="/legal/acceptable-use" target="_blank" rel="noopener noreferrer" className="text-[#3486cf] hover:underline">Acceptable Use Policy</a>, and{" "}
                  <a href="/legal/content-safety" target="_blank" rel="noopener noreferrer" className="text-[#3486cf] hover:underline">Content Safety Policy</a>, and acknowledge the{" "}
                  <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-[#3486cf] hover:underline">Privacy Policy</a>.
                </span>
              </label>
              {fieldErrors.legalConsent && (
                <p className="text-xs text-red-500 ml-7">{fieldErrors.legalConsent}</p>
              )}
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full py-3 mt-2">
              {loading ? "Creating account…" : "Create account"}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500 mt-4">
            Already have an account?{" "}
            <Link href="/auth/login" className="text-[#3486cf] font-medium hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
