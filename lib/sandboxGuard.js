// ─────────────────────────────────────────────────────────────────────────────
// STRIPE MIGRATION SANDBOX SAFETY GUARD  (preview-only; pure + env-driven)
// ─────────────────────────────────────────────────────────────────────────────
//
// Purpose (spec: "PREVIEW ENVIRONMENT SAFETY"):
//   The Stripe Connect migration is tested on a Vercel PREVIEW deployment. That
//   preview must NEVER touch live money, live customers, or production data. This
//   module is the single, server-side authority that:
//
//     1. Detects LIVE Stripe credentials and REFUSES to process payments while
//        the sandbox guard is active (so a mis-scoped live key can't charge a
//        real card from the test environment).
//     2. Verifies the frontend + backend Stripe keys are the intended TEST keys.
//     3. Verifies Firebase Admin + client Firebase point at the dedicated test
//        project (not production).
//     4. Blocks real external side-effects (customer email / SMS / calendar /
//        alerts) during sandbox testing.
//     5. Exposes a credential-free diagnostic (see the sandbox-status route).
//
// IMPORTANT — zero production impact:
//   The guard is INERT unless STRIPE_SANDBOX_GUARD is explicitly truthy. That
//   flag is set ONLY on the migration preview. In production (and on every
//   unrelated preview branch) the flag is unset, every function here no-ops /
//   returns "allowed", and nothing changes. This module performs NO I/O and
//   NEVER reads or returns secret values.

export class SandboxGuardError extends Error {
  constructor(reason, details = {}) {
    super("SANDBOX_GUARD_BLOCKED");
    this.code = "SANDBOX_GUARD_BLOCKED";
    this.reason = reason;       // internal only — never sent to customers
    this.details = details;     // non-secret booleans for diagnostics
  }
}

function env() {
  return typeof process !== "undefined" ? process.env : {};
}

function truthy(v) {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

// Is the migration sandbox guard switched on for this deployment?
export function sandboxGuardActive(e = env()) {
  return truthy(e.STRIPE_SANDBOX_GUARD);
}

// Classify a Stripe key by prefix WITHOUT revealing it. Secret: sk_/rk_;
// publishable: pk_. Returns "live" | "test" | "missing" | "unknown".
export function stripeKeyMode(key) {
  const k = String(key || "");
  if (!k) return "missing";
  if (/^(sk|rk|pk)_live_/.test(k)) return "live";
  if (/^(sk|rk|pk)_test_/.test(k)) return "test";
  return "unknown";
}

// Best-effort extraction of the Firebase project id from the admin service
// account JSON — only the (non-secret) project_id is read; keys are ignored.
export function firebaseAdminProjectId(e = env()) {
  const raw = e.FIREBASE_SERVICE_ACCOUNT_JSON || e.FIREBASE_SERVICE_ACCOUNT || "";
  if (!raw) return null;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed?.project_id || null;
  } catch {
    return null;
  }
}

export function firebaseClientProjectId(e = env()) {
  return e.NEXT_PUBLIC_FIREBASE_PROJECT_ID || null;
}

// Full configuration assessment. Pure: pass env for tests. Returns ONLY
// non-secret booleans / modes / ids safe to surface to an authorized admin.
export function assessSandboxConfig(e = env()) {
  const active = sandboxGuardActive(e);

  const secretMode = stripeKeyMode(e.STRIPE_SECRET_KEY);
  const publishableMode = stripeKeyMode(
    e.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || e.STRIPE_PUBLISHABLE_KEY
  );

  const adminProject = firebaseAdminProjectId(e);
  const clientProject = firebaseClientProjectId(e);
  const expectedTestProject = e.FIREBASE_TEST_PROJECT_ID || null;

  // Credentials must both be TEST keys for sandbox payments to be allowed.
  const stripeIsTest = secretMode === "test" && (publishableMode === "test" || publishableMode === "missing");
  const anyLiveStripe = secretMode === "live" || publishableMode === "live";

  // Firebase: if a dedicated test project id is declared, both admin + client
  // must match it. If none is declared, we can only confirm admin==client (a
  // weaker check) and flag that the dedicated-project assertion is unverified.
  let firebaseIsTest;
  let firebaseReason;
  if (expectedTestProject) {
    firebaseIsTest = !!adminProject && adminProject === expectedTestProject
      && (!clientProject || clientProject === expectedTestProject);
    firebaseReason = firebaseIsTest ? null
      : "admin/client Firebase project does not match FIREBASE_TEST_PROJECT_ID";
  } else {
    firebaseIsTest = false; // cannot positively confirm without an expected id
    firebaseReason = "FIREBASE_TEST_PROJECT_ID is not set — cannot verify a dedicated test project";
  }

  const sideEffectsAllowed = !active || truthy(e.STRIPE_SANDBOX_ALLOW_SIDE_EFFECTS);

  // Payments are allowed when: guard inactive (prod / unrelated preview → normal
  // behavior), OR guard active AND stripe keys are test AND no live key present.
  const paymentsAllowed = !active || (stripeIsTest && !anyLiveStripe);

  const blockers = [];
  if (active) {
    if (anyLiveStripe) blockers.push("live_stripe_credentials_detected");
    if (!stripeIsTest) blockers.push("stripe_keys_not_test_mode");
    if (!firebaseIsTest) blockers.push("firebase_not_dedicated_test_project");
  }

  return {
    sandboxGuardActive: active,
    stripeSecretMode: secretMode,              // live|test|missing|unknown (NO key value)
    stripePublishableMode: publishableMode,
    stripeIsTest,
    anyLiveStripeDetected: anyLiveStripe,
    firebaseAdminProjectId: adminProject,      // project id is not a secret
    firebaseClientProjectId: clientProject,
    expectedTestProject,
    firebaseIsDedicatedTestProject: firebaseIsTest,
    firebaseReason,
    externalSideEffectsAllowed: sideEffectsAllowed,
    directChargesEnabled: truthy(e.STRIPE_DIRECT_CHARGES_ENABLED),
    paymentsAllowed,
    blockers,
    // A single human-readable headline for the diagnostic UI.
    headline: !active
      ? "Sandbox guard inactive (normal environment)"
      : paymentsAllowed
        ? (firebaseIsTest ? "Sandbox verified — safe to test" : "Stripe sandbox OK, but Firebase test project unverified")
        : "BLOCKED — unsafe sandbox configuration",
  };
}

// Throw SandboxGuardError if the sandbox guard is active and payments are not
// safe to process. Call at the top of every tenant-client payment-creation path.
// No-op when the guard is inactive (production / unrelated previews).
export function assertSandboxPaymentsAllowed(e = env()) {
  const a = assessSandboxConfig(e);
  if (a.sandboxGuardActive && !a.paymentsAllowed) {
    throw new SandboxGuardError(
      `sandbox guard blocked payment: ${a.blockers.join(", ") || "unsafe configuration"}`,
      { blockers: a.blockers }
    );
  }
  return true;
}

// Are real external side-effects (customer email / SMS / calendar / alert email)
// allowed to leave the system right now? False while the sandbox guard is active
// (unless STRIPE_SANDBOX_ALLOW_SIDE_EFFECTS=1 is explicitly set for a test run).
export function externalSideEffectsAllowed(e = env()) {
  return assessSandboxConfig(e).externalSideEffectsAllowed;
}
