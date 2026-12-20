import { describe, it, expect } from "vitest";
import {
  sandboxGuardActive,
  stripeKeyMode,
  firebaseAdminProjectId,
  assessSandboxConfig,
  assertSandboxPaymentsAllowed,
  externalSideEffectsAllowed,
  SandboxGuardError,
} from "@/lib/sandboxGuard";

const TEST_SK = "sk_test_abc";
const TEST_PK = "pk_test_abc";
const LIVE_SK = "sk_live_abc";
const LIVE_PK = "pk_live_abc";

const svc = (projectId) => JSON.stringify({ project_id: projectId, private_key: "x" });

describe("stripeKeyMode", () => {
  it("classifies keys by prefix without echoing the value", () => {
    expect(stripeKeyMode(TEST_SK)).toBe("test");
    expect(stripeKeyMode(LIVE_SK)).toBe("live");
    expect(stripeKeyMode("rk_live_x")).toBe("live");
    expect(stripeKeyMode("pk_test_x")).toBe("test");
    expect(stripeKeyMode("")).toBe("missing");
    expect(stripeKeyMode("whatever")).toBe("unknown");
  });
});

describe("firebaseAdminProjectId", () => {
  it("reads only the project id from the service-account JSON", () => {
    expect(firebaseAdminProjectId({ FIREBASE_SERVICE_ACCOUNT_JSON: svc("kyoria-test") })).toBe("kyoria-test");
    expect(firebaseAdminProjectId({})).toBeNull();
    expect(firebaseAdminProjectId({ FIREBASE_SERVICE_ACCOUNT_JSON: "not json" })).toBeNull();
  });
});

describe("guard is INERT when not activated (production / unrelated previews)", () => {
  const prodEnv = { STRIPE_SECRET_KEY: LIVE_SK, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: LIVE_PK };
  it("reports not-active, payments allowed, side-effects allowed", () => {
    const a = assessSandboxConfig(prodEnv);
    expect(a.sandboxGuardActive).toBe(false);
    expect(a.paymentsAllowed).toBe(true);
    expect(a.externalSideEffectsAllowed).toBe(true);
    expect(sandboxGuardActive(prodEnv)).toBe(false);
  });
  it("never throws from the payment assertion", () => {
    expect(() => assertSandboxPaymentsAllowed(prodEnv)).not.toThrow();
  });
});

describe("guard ACTIVE blocks live credentials", () => {
  it("BLOCKS payments when a live Stripe key is present", () => {
    const env = {
      STRIPE_SANDBOX_GUARD: "1",
      STRIPE_SECRET_KEY: LIVE_SK,
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: LIVE_PK,
      FIREBASE_SERVICE_ACCOUNT_JSON: svc("kyoria-prod"),
      FIREBASE_TEST_PROJECT_ID: "kyoria-test",
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: "kyoria-prod",
    };
    const a = assessSandboxConfig(env);
    expect(a.sandboxGuardActive).toBe(true);
    expect(a.anyLiveStripeDetected).toBe(true);
    expect(a.paymentsAllowed).toBe(false);
    expect(a.blockers).toContain("live_stripe_credentials_detected");
    expect(a.headline).toMatch(/BLOCKED/);
  });

  it("throws SandboxGuardError (no secret in message) when blocked", () => {
    const env = { STRIPE_SANDBOX_GUARD: "1", STRIPE_SECRET_KEY: LIVE_SK };
    let err;
    try { assertSandboxPaymentsAllowed(env); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(SandboxGuardError);
    expect(err.code).toBe("SANDBOX_GUARD_BLOCKED");
    expect(JSON.stringify(err.details)).not.toContain(LIVE_SK);
  });
});

describe("guard ACTIVE allows a provably-test sandbox", () => {
  const env = {
    STRIPE_SANDBOX_GUARD: "1",
    STRIPE_SECRET_KEY: TEST_SK,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: TEST_PK,
    FIREBASE_SERVICE_ACCOUNT_JSON: svc("kyoria-test"),
    FIREBASE_TEST_PROJECT_ID: "kyoria-test",
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: "kyoria-test",
  };
  it("allows payments and confirms the dedicated Firebase test project", () => {
    const a = assessSandboxConfig(env);
    expect(a.paymentsAllowed).toBe(true);
    expect(a.stripeIsTest).toBe(true);
    expect(a.firebaseIsDedicatedTestProject).toBe(true);
    expect(a.blockers).toHaveLength(0);
    expect(() => assertSandboxPaymentsAllowed(env)).not.toThrow();
  });
  it("suppresses external side-effects by default while active", () => {
    expect(externalSideEffectsAllowed(env)).toBe(false);
  });
  it("re-enables side-effects only with the explicit allow flag", () => {
    expect(externalSideEffectsAllowed({ ...env, STRIPE_SANDBOX_ALLOW_SIDE_EFFECTS: "1" })).toBe(true);
  });
});

describe("guard ACTIVE but Firebase test project unverified", () => {
  it("flags a Firebase blocker while still refusing to leak secrets", () => {
    const env = {
      STRIPE_SANDBOX_GUARD: "1",
      STRIPE_SECRET_KEY: TEST_SK,
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: TEST_PK,
      FIREBASE_SERVICE_ACCOUNT_JSON: svc("kyoria-prod"),
      FIREBASE_TEST_PROJECT_ID: "kyoria-test",
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: "kyoria-prod",
    };
    const a = assessSandboxConfig(env);
    // Stripe is test → payments allowed, but Firebase is not the dedicated test project.
    expect(a.paymentsAllowed).toBe(true);
    expect(a.firebaseIsDedicatedTestProject).toBe(false);
    expect(a.blockers).toContain("firebase_not_dedicated_test_project");
    // The diagnostic must never contain a secret value.
    expect(JSON.stringify(a)).not.toContain("private_key");
  });
});
