import { describe, it, expect } from "vitest";
import {
  SUPPORT_TTL_MS, SUPPORT_FRESH_2FA_MS, SUPPORT_MODES, SUPPORT_HEADER,
  normalizeMode, toMs, isSessionActive, sessionRemainingMs, maskEmail,
} from "@/lib/supportSession";

describe("supportSession constants", () => {
  it("uses a 15-minute TTL and a 10-minute fresh-2FA window", () => {
    expect(SUPPORT_TTL_MS).toBe(15 * 60 * 1000);
    expect(SUPPORT_FRESH_2FA_MS).toBe(10 * 60 * 1000);
    expect(SUPPORT_HEADER).toBe("x-support-session");
    expect(SUPPORT_MODES).toEqual({ BUSINESS: "business", AGENT: "agent" });
  });
});

describe("normalizeMode", () => {
  it("accepts the two valid modes, case/space-insensitively", () => {
    expect(normalizeMode("business")).toBe("business");
    expect(normalizeMode(" AGENT ")).toBe("agent");
    expect(normalizeMode("Business")).toBe("business");
  });
  it("rejects anything else", () => {
    expect(normalizeMode("owner")).toBeNull();
    expect(normalizeMode("")).toBeNull();
    expect(normalizeMode(null)).toBeNull();
    expect(normalizeMode(undefined)).toBeNull();
    expect(normalizeMode("admin")).toBeNull();
  });
});

describe("toMs", () => {
  it("handles ISO strings, Dates, Firestore Timestamps and {seconds}", () => {
    const iso = "2026-01-01T00:00:00.000Z";
    const ms = Date.parse(iso);
    expect(toMs(iso)).toBe(ms);
    expect(toMs(new Date(iso))).toBe(ms);
    expect(toMs({ toMillis: () => ms })).toBe(ms);
    expect(toMs({ toDate: () => new Date(iso) })).toBe(ms);
    expect(toMs({ seconds: ms / 1000 })).toBe(ms);
  });
  it("returns null for empty/invalid values", () => {
    expect(toMs(null)).toBeNull();
    expect(toMs(undefined)).toBeNull();
    expect(toMs("")).toBeNull();
    expect(toMs("not-a-date")).toBeNull();
  });
});

describe("isSessionActive", () => {
  const now = 1_000_000;
  it("is active when not ended and not expired", () => {
    expect(isSessionActive({ expiresAt: new Date(now + 60_000).toISOString(), endedAt: null }, now)).toBe(true);
  });
  it("is inactive when ended early", () => {
    expect(isSessionActive({ expiresAt: new Date(now + 60_000).toISOString(), endedAt: new Date(now).toISOString() }, now)).toBe(false);
  });
  it("is inactive once expired", () => {
    expect(isSessionActive({ expiresAt: new Date(now - 1).toISOString(), endedAt: null }, now)).toBe(false);
  });
  it("is inactive with no/invalid expiry or no session", () => {
    expect(isSessionActive({ endedAt: null }, now)).toBe(false);
    expect(isSessionActive(null, now)).toBe(false);
  });
});

describe("sessionRemainingMs", () => {
  const now = 1_000_000;
  it("returns the ms left before expiry", () => {
    expect(sessionRemainingMs({ expiresAt: new Date(now + 90_000).toISOString() }, now)).toBe(90_000);
  });
  it("never goes negative and is 0 with no expiry", () => {
    expect(sessionRemainingMs({ expiresAt: new Date(now - 5_000).toISOString() }, now)).toBe(0);
    expect(sessionRemainingMs({}, now)).toBe(0);
    expect(sessionRemainingMs(null, now)).toBe(0);
  });
});

describe("maskEmail", () => {
  it("shows only the first two chars of the local part", () => {
    expect(maskEmail("jane@example.com")).toBe("ja***@example.com");
    expect(maskEmail("sarina.realtor@gmail.com")).toBe("sa***@gmail.com");
  });
  it("is safe on empty/short/garbage input", () => {
    expect(maskEmail("")).toBe("");
    expect(maskEmail(null)).toBe("");
    expect(maskEmail("a@b.com")).toBe("a@b.com"); // too short to mask -> unchanged
  });
});
