import { describe, it, expect, beforeEach } from "vitest";
import {
  CLASSIFICATION, ACCOUNT_STATE, SOFT_DELETE_WINDOW_DAYS,
  normalizeClassification, isProtected, classifyDefault, accountOf,
  isPayingTenant, countsForInfraCost, isPastSoftDeleteWindow,
  purgeBlockers, canPurge,
} from "@/lib/accountClassification";

// The production tenant id hardcoded in lib/plans.js BUILTIN_FEE_EXEMPT_TENANT_IDS.
const PROD_TENANT_ID = "JGCgGm6SBcf40Y5oIKUg";
const OWNER_EMAIL = "complexdesign123@gmail.com";

beforeEach(() => {
  process.env.SUPERADMIN_EMAILS = "";
  process.env.SUPERADMIN_UIDS = "";
});

// ─────────────────────────────── Protection ────────────────────────────────
describe("isProtected — immutable protection signals", () => {
  it("protects the production tenant by id", () => {
    expect(isProtected({ id: PROD_TENANT_ID })).toBe(true);
  });
  it("protects a superadmin-owned tenant by owner email", () => {
    expect(isProtected({ id: "whatever", ownerEmail: OWNER_EMAIL })).toBe(true);
    expect(isProtected({ id: "whatever", email: OWNER_EMAIL })).toBe(true);
  });
  it("does NOT protect an ordinary tenant", () => {
    expect(isProtected({ id: "random123", ownerEmail: "someone@else.com" })).toBe(false);
  });
  it("is false for nullish input", () => {
    expect(isProtected(null)).toBe(false);
    expect(isProtected(undefined)).toBe(false);
  });
  it("a stored protected:false can NEVER unprotect a computed-protected tenant", () => {
    const acct = accountOf({ id: PROD_TENANT_ID, account: { protected: false } });
    expect(acct.protected).toBe(true);
  });
});

// ─────────────────────────────── Defaults ──────────────────────────────────
describe("classifyDefault — seed behavior", () => {
  it("protected accounts seed INTERNAL + complimentary", () => {
    const d = classifyDefault({ id: PROD_TENANT_ID });
    expect(d.classification).toBe(CLASSIFICATION.INTERNAL);
    expect(d.complimentary).toBe(true);
    expect(d.isProtected).toBe(true);
  });
  it("everything else defaults to TEST, not complimentary", () => {
    const d = classifyDefault({ id: "legacy-test-acct" });
    expect(d.classification).toBe(CLASSIFICATION.TEST);
    expect(d.complimentary).toBe(false);
    expect(d.isProtected).toBe(false);
  });
});

describe("accountOf — stored merged over defaults", () => {
  it("uses stored classification when present and flags seeded", () => {
    const a = accountOf({ id: "x", account: { classification: "production" } });
    expect(a.classification).toBe(CLASSIFICATION.PRODUCTION);
    expect(a.seeded).toBe(true);
  });
  it("falls back to default (TEST) when nothing stored, seeded=false", () => {
    const a = accountOf({ id: "x" });
    expect(a.classification).toBe(CLASSIFICATION.TEST);
    expect(a.seeded).toBe(false);
  });
  it("defaults state to active and carries archive/suspend timestamps", () => {
    const a = accountOf({ id: "x", account: { state: "archived", archivedAt: "2026-01-01T00:00:00Z" } });
    expect(a.state).toBe(ACCOUNT_STATE.ARCHIVED);
    expect(a.archivedAt).toBe("2026-01-01T00:00:00Z");
  });
  it("ignores an invalid stored state", () => {
    const a = accountOf({ id: "x", account: { state: "bogus" } });
    expect(a.state).toBe(ACCOUNT_STATE.ACTIVE);
  });
});

describe("normalizeClassification", () => {
  it("accepts known values case-insensitively", () => {
    expect(normalizeClassification("PRODUCTION")).toBe("production");
    expect(normalizeClassification("Test")).toBe("test");
  });
  it("rejects unknown values", () => {
    expect(normalizeClassification("garbage")).toBe(null);
    expect(normalizeClassification("")).toBe(null);
    expect(normalizeClassification(null)).toBe(null);
  });
});

// ─────────────────────────── Paying-tenant exclusions ──────────────────────
describe("isPayingTenant — revenue inclusion rules", () => {
  it("a production tenant with an active subscription counts", () => {
    expect(isPayingTenant({ id: "cust1", account: { classification: "production" }, subscriptionStatus: "active" })).toBe(true);
  });
  it("internal/test/demo never count even if active", () => {
    for (const c of ["internal", "test", "demo"]) {
      expect(isPayingTenant({ id: "x", account: { classification: c }, subscriptionStatus: "active" })).toBe(false);
    }
  });
  it("complimentary never counts", () => {
    expect(isPayingTenant({ id: "x", account: { classification: "production", complimentary: true }, subscriptionStatus: "active" })).toBe(false);
  });
  it("non-active subscription states are excluded", () => {
    for (const s of ["trialing", "past_due", "canceled", "incomplete", undefined]) {
      expect(isPayingTenant({ id: "x", account: { classification: "production" }, subscriptionStatus: s })).toBe(false);
    }
  });
  it("the protected production tenant (INTERNAL + complimentary) is NOT a paying tenant", () => {
    expect(isPayingTenant({ id: PROD_TENANT_ID, subscriptionStatus: "active" })).toBe(false);
  });
});

describe("countsForInfraCost", () => {
  it("always true — infra cost counts while resources exist", () => {
    expect(countsForInfraCost({ account: { classification: "test" } })).toBe(true);
    expect(countsForInfraCost({ account: { state: "archived" } })).toBe(true);
  });
});

// ─────────────────────────── Soft-delete window ────────────────────────────
describe("isPastSoftDeleteWindow", () => {
  const DAY = 24 * 60 * 60 * 1000;
  it("false with no archivedAt", () => {
    expect(isPastSoftDeleteWindow(null)).toBe(false);
  });
  it("false before the window elapses", () => {
    const archivedAt = new Date(Date.now() - 5 * DAY).toISOString();
    expect(isPastSoftDeleteWindow(archivedAt)).toBe(false);
  });
  it("true after the window elapses", () => {
    const archivedAt = new Date(Date.now() - (SOFT_DELETE_WINDOW_DAYS + 1) * DAY).toISOString();
    expect(isPastSoftDeleteWindow(archivedAt)).toBe(true);
  });
  it("false for an unparseable date", () => {
    expect(isPastSoftDeleteWindow("not-a-date")).toBe(false);
  });
});

// ─────────────────────────── Purge gate (fail closed) ──────────────────────
describe("purgeBlockers — single source of truth, fails closed", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const archivedLongAgo = () => new Date(Date.now() - (SOFT_DELETE_WINDOW_DAYS + 1) * DAY).toISOString();

  // A fully clean, purge-ALLOWED context.
  const allowedCtx = () => ({
    isProtected: false,
    hasActiveSubscription: false,
    outstandingCents: 0,
    hasSharedResources: false,
    hasUnresolvedOwnership: false,
    state: ACCOUNT_STATE.ARCHIVED,
    archivedAt: archivedLongAgo(),
  });

  it("allows purge only when every safeguard passes", () => {
    expect(purgeBlockers(allowedCtx())).toEqual([]);
    expect(canPurge(allowedCtx())).toBe(true);
  });

  it("protected account can NEVER be purged", () => {
    const codes = purgeBlockers({ ...allowedCtx(), isProtected: true }).map(b => b.code);
    expect(codes).toContain("protected");
    expect(canPurge({ ...allowedCtx(), isProtected: true })).toBe(false);
  });

  it("active subscription blocks purge", () => {
    expect(purgeBlockers({ ...allowedCtx(), hasActiveSubscription: true }).map(b => b.code)).toContain("active_subscription");
  });

  it("outstanding financial obligation blocks purge", () => {
    expect(purgeBlockers({ ...allowedCtx(), outstandingCents: 150 }).map(b => b.code)).toContain("financial_obligation");
  });

  it("shared resources block purge", () => {
    expect(purgeBlockers({ ...allowedCtx(), hasSharedResources: true }).map(b => b.code)).toContain("shared_resources");
  });

  it("unresolved ownership blocks purge", () => {
    expect(purgeBlockers({ ...allowedCtx(), hasUnresolvedOwnership: true }).map(b => b.code)).toContain("unresolved_ownership");
  });

  it("a non-archived account cannot be purged (must soft-delete first)", () => {
    expect(purgeBlockers({ ...allowedCtx(), state: ACCOUNT_STATE.ACTIVE }).map(b => b.code)).toContain("not_archived");
  });

  it("an archived account still inside the recovery window cannot be purged", () => {
    const recent = new Date(Date.now() - 2 * DAY).toISOString();
    expect(purgeBlockers({ ...allowedCtx(), archivedAt: recent }).map(b => b.code)).toContain("within_recovery_window");
  });

  it("an empty/default context fails closed (never silently purgeable)", () => {
    expect(canPurge({})).toBe(false);
    expect(canPurge()).toBe(false);
  });
});
