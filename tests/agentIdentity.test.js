import { describe, it, expect } from "vitest";
import {
  PORTAL_STATUS, CUSTOMER_PORTAL_STATUS, ACTIVE_WINDOW_DAYS,
  normalizeEmail, agentDocKey,
  portalStatusOf, isRegisteredAgent, isInvitedAgent, higherStatus,
  customerPortalStatus, mergeAgentIdentities, countIdentities,
} from "@/lib/agentIdentity";

const DAY = 24 * 60 * 60 * 1000;

// ───────────────────────── Keying / normalization ──────────────────────────
describe("normalizeEmail + agentDocKey", () => {
  it("lowercases and trims the email", () => {
    expect(normalizeEmail("  Jane@Example.COM ")).toBe("jane@example.com");
    expect(normalizeEmail(null)).toBe("");
  });

  it("keys the same email identically across tenants (one auth identity)", () => {
    const a = agentDocKey("Jane@Example.com");
    const b = agentDocKey("jane@example.com ");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-zA-Z0-9]+$/); // base64 stripped of non-alnum
    expect(a.length).toBeLessThanOrEqual(32);
  });

  it("matches the write-path keying formula exactly", () => {
    const email = "agent@brokerage.com";
    const expected = Buffer.from(email).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
    expect(agentDocKey(email)).toBe(expected);
  });
});

// ───────────────────── Portal-status classification rule ────────────────────
describe("portalStatusOf — the counting rule", () => {
  it("hasAccount===true ⇒ registered", () => {
    expect(portalStatusOf({ hasAccount: true, accessToken: "x" })).toBe(PORTAL_STATUS.REGISTERED);
    expect(isRegisteredAgent({ hasAccount: true })).toBe(true);
  });

  it("accessToken without hasAccount ⇒ invited (NOT registered)", () => {
    const doc = { accessToken: "tok123" };
    expect(portalStatusOf(doc)).toBe(PORTAL_STATUS.INVITED);
    expect(isRegisteredAgent(doc)).toBe(false);
    expect(isInvitedAgent(doc)).toBe(true);
  });

  it("neither flag ⇒ contact-only (a customer record, never an account)", () => {
    expect(portalStatusOf({ name: "Jane", totalOrders: 3 })).toBe(PORTAL_STATUS.CONTACT_ONLY);
    expect(portalStatusOf(null)).toBe(PORTAL_STATUS.CONTACT_ONLY);
    expect(isRegisteredAgent({ totalOrders: 99 })).toBe(false);
  });

  it("hasAccount falsy-but-present stays non-registered", () => {
    expect(portalStatusOf({ hasAccount: false, accessToken: "t" })).toBe(PORTAL_STATUS.INVITED);
    expect(portalStatusOf({ hasAccount: 0 })).toBe(PORTAL_STATUS.CONTACT_ONLY);
  });
});

describe("higherStatus — strongest across tenants", () => {
  it("registered beats invited beats contact-only", () => {
    expect(higherStatus(PORTAL_STATUS.CONTACT_ONLY, PORTAL_STATUS.INVITED)).toBe(PORTAL_STATUS.INVITED);
    expect(higherStatus(PORTAL_STATUS.INVITED, PORTAL_STATUS.REGISTERED)).toBe(PORTAL_STATUS.REGISTERED);
    expect(higherStatus(PORTAL_STATUS.REGISTERED, PORTAL_STATUS.CONTACT_ONLY)).toBe(PORTAL_STATUS.REGISTERED);
  });
});

// ───────────────────── Dedupe-by-email aggregation ─────────────────────────
describe("mergeAgentIdentities — one row per email, many associations", () => {
  it("collapses the same person across tenants into a single identity", () => {
    const rows = mergeAgentIdentities([
      { email: "Jane@x.com", tenantId: "t1", businessName: "Biz One", doc: { name: "Jane Doe", accessToken: "tok" }, bookingCount: 2, galleryCount: 1 },
      { email: "jane@x.com", tenantId: "t2", businessName: "Biz Two", doc: { hasAccount: true, phone: "619", company: "KW" }, bookingCount: 3, galleryCount: 4 },
    ]);
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.email).toBe("jane@x.com");
    expect(r.tenantAssociations).toHaveLength(2);
    // strongest status wins across tenants
    expect(r.portalStatus).toBe(PORTAL_STATUS.REGISTERED);
    // aggregate counts summed
    expect(r.bookingCount).toBe(5);
    expect(r.galleryCount).toBe(5);
    // most complete profile filled in from whichever tenant had it
    expect(r.fullName).toBe("Jane Doe");
    expect(r.phone).toBe("619");
    expect(r.brokerage).toBe("KW");
  });

  it("keeps distinct emails as distinct identities", () => {
    const rows = mergeAgentIdentities([
      { email: "a@x.com", tenantId: "t1", doc: { hasAccount: true } },
      { email: "b@x.com", tenantId: "t1", doc: {} },
    ]);
    expect(rows).toHaveLength(2);
  });

  it("drops associations with no email", () => {
    const rows = mergeAgentIdentities([{ email: "", tenantId: "t1", doc: {} }]);
    expect(rows).toHaveLength(0);
  });

  it("records the earliest registration date across tenants", () => {
    const rows = mergeAgentIdentities([
      { email: "a@x.com", tenantId: "t1", doc: { hasAccount: true }, createdAtMs: 2000 },
      { email: "a@x.com", tenantId: "t2", doc: { hasAccount: true }, createdAtMs: 1000 },
    ]);
    expect(rows[0].registeredAtMs).toBe(1000);
  });
});

// ───────────────────── Directory counting (analytics rule) ──────────────────
describe("countIdentities — contacts never counted as registered", () => {
  const rows = mergeAgentIdentities([
    { email: "reg@x.com", tenantId: "t1", doc: { hasAccount: true } },
    { email: "inv@x.com", tenantId: "t1", doc: { accessToken: "tok" } },
    { email: "contact@x.com", tenantId: "t1", doc: { name: "No account" } },
  ]);

  it("buckets registered / invited / contact-only separately", () => {
    const c = countIdentities(rows, { authByEmail: {}, now: 0 });
    expect(c.total).toBe(3);
    expect(c.registered).toBe(1);
    expect(c.invited).toBe(1);
    expect(c.contactOnly).toBe(1);
  });

  it("counts monthly-active only for registered agents with a recent login", () => {
    const now = 100 * DAY;
    const c = countIdentities(rows, {
      authByEmail: { "reg@x.com": { lastLoginAtMs: now - 5 * DAY } },
      now,
    });
    expect(c.monthlyActive).toBe(1);
  });

  it("does not count a stale login as monthly-active", () => {
    const now = 100 * DAY;
    const c = countIdentities(rows, {
      authByEmail: { "reg@x.com": { lastLoginAtMs: now - 60 * DAY } },
      now,
    });
    expect(c.monthlyActive).toBe(0);
  });

  it("counts a disabled registered account as suspended", () => {
    const c = countIdentities(rows, {
      authByEmail: { "reg@x.com": { disabled: true } },
      now: 0,
    });
    expect(c.suspended).toBe(1);
  });
});

// ───────────────────── customerPortalStatus (Part 5) ────────────────────────
describe("customerPortalStatus — live auth overlay on registered accounts", () => {
  const now = 100 * DAY;

  it("contact-only / invited keep their base status regardless of auth", () => {
    expect(customerPortalStatus({ name: "x" }, null, { now })).toBe(CUSTOMER_PORTAL_STATUS.CONTACT_ONLY);
    expect(customerPortalStatus({ accessToken: "t" }, null, { now })).toBe(CUSTOMER_PORTAL_STATUS.INVITED);
  });

  it("registered + disabled ⇒ suspended", () => {
    expect(customerPortalStatus({ hasAccount: true }, { disabled: true }, { now })).toBe(CUSTOMER_PORTAL_STATUS.SUSPENDED);
  });

  it("registered + recent login ⇒ active", () => {
    expect(customerPortalStatus({ hasAccount: true }, { lastLoginAtMs: now - 3 * DAY }, { now })).toBe(CUSTOMER_PORTAL_STATUS.ACTIVE);
  });

  it("registered + stale login ⇒ inactive", () => {
    expect(customerPortalStatus({ hasAccount: true }, { lastLoginAtMs: now - 90 * DAY }, { now })).toBe(CUSTOMER_PORTAL_STATUS.INACTIVE);
  });

  it("registered + no login recorded ⇒ registered", () => {
    expect(customerPortalStatus({ hasAccount: true }, { lastLoginAtMs: 0 }, { now })).toBe(CUSTOMER_PORTAL_STATUS.REGISTERED);
    expect(customerPortalStatus({ hasAccount: true }, null, { now })).toBe(CUSTOMER_PORTAL_STATUS.REGISTERED);
  });

  it("uses the default active window of 30 days", () => {
    expect(ACTIVE_WINDOW_DAYS).toBe(30);
    const edgeInside = customerPortalStatus({ hasAccount: true }, { lastLoginAtMs: now - 29 * DAY }, { now });
    const edgeOutside = customerPortalStatus({ hasAccount: true }, { lastLoginAtMs: now - 31 * DAY }, { now });
    expect(edgeInside).toBe(CUSTOMER_PORTAL_STATUS.ACTIVE);
    expect(edgeOutside).toBe(CUSTOMER_PORTAL_STATUS.INACTIVE);
  });
});
