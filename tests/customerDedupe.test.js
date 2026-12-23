import { describe, it, expect } from "vitest";
import {
  hasMailtoPrefix, stripMailto, sanitizeEmail,
  normalizePhone, normalizeName,
  findDuplicateClusters, planMerge,
} from "@/lib/customerDedupe";

// ───────────────────────── Email normalization ─────────────────────────────
describe("mailto handling + email sanitization", () => {
  it("detects mailto: prefixes (plain and URL-encoded)", () => {
    expect(hasMailtoPrefix("mailto:jane@x.com")).toBe(true);
    expect(hasMailtoPrefix(" MAILTO:jane@x.com")).toBe(true);
    expect(hasMailtoPrefix("mailto%3Ajane@x.com")).toBe(true);
    expect(hasMailtoPrefix("jane@x.com")).toBe(false);
    expect(hasMailtoPrefix(null)).toBe(false);
  });

  it("strips a mailto: prefix and trims", () => {
    expect(stripMailto("mailto:jane@x.com")).toBe("jane@x.com");
    expect(stripMailto("  mailto:Jane@X.com ")).toBe("Jane@X.com");
    expect(stripMailto("mailto%3Ajane@x.com")).toBe("jane@x.com");
    expect(stripMailto("plain@x.com")).toBe("plain@x.com");
  });

  it("sanitizeEmail removes mailto, trims and lowercases", () => {
    expect(sanitizeEmail("mailto:Jane@Example.COM")).toBe("jane@example.com");
    expect(sanitizeEmail("  JANE@EXAMPLE.com ")).toBe("jane@example.com");
    expect(sanitizeEmail(null)).toBe("");
  });

  it("a mailto: twin collapses onto its clean address", () => {
    expect(sanitizeEmail("mailto:sarina@realty.com")).toBe(sanitizeEmail("sarina@realty.com"));
  });
});

// ───────────────────────── Phone / name normalization ──────────────────────
describe("normalizePhone", () => {
  it("keeps digits only and drops a leading US country code", () => {
    expect(normalizePhone("(619) 555-1234")).toBe("6195551234");
    expect(normalizePhone("+1 619 555 1234")).toBe("6195551234");
    expect(normalizePhone("16195551234")).toBe("6195551234");
    expect(normalizePhone("6195551234")).toBe("6195551234");
  });
  it("returns empty when nothing is comparable", () => {
    expect(normalizePhone("")).toBe("");
    expect(normalizePhone(null)).toBe("");
    expect(normalizePhone("abc")).toBe("");
  });
});

describe("normalizeName", () => {
  it("lowercases, collapses whitespace and trims", () => {
    expect(normalizeName("  Sarina   Patel ")).toBe("sarina patel");
    expect(normalizeName("SARINA PATEL")).toBe("sarina patel");
  });
});

// ───────────────────────── The Sarina case ─────────────────────────────────
describe("findDuplicateClusters — the Sarina case", () => {
  const sarina = [
    { id: "a", name: "Sarina Patel", email: "mailto:sarina@realty.com", phone: "(619) 555-0001", company: "Realty One", hasAccount: false },
    { id: "b", name: "Sarina Patel", email: "sarina@realty.com",        phone: "619-555-0001",   company: "Realty One", hasAccount: false },
    { id: "c", name: "Sarina Patel", email: "sarina.patel@homes.com",   phone: "6195550001",     company: "Homes Co",   hasAccount: false },
    { id: "z", name: "Totally Unrelated", email: "other@x.com", phone: "7025559999", company: "", hasAccount: false },
  ];

  it("clusters all three Sarina records into one group, excluding the unrelated record", () => {
    const clusters = findDuplicateClusters(sarina);
    expect(clusters).toHaveLength(1);
    const ids = clusters[0].members.map((m) => m.id).sort();
    expect(ids).toEqual(["a", "b", "c"]);
  });

  it("links by both email (mailto twin) and phone, and flags the malformed email", () => {
    const [c] = findDuplicateClusters(sarina);
    expect(c.matchedBy).toContain("email"); // a + b collapse via mailto strip
    expect(c.matchedBy).toContain("phone"); // all three share a phone
    expect(c.confidence).toBe("high");
    const mailtoMember = c.members.find((m) => m.id === "a");
    expect(mailtoMember.emailHadMailto).toBe(true);
  });

  it("phone-only match is medium confidence; name-only is low", () => {
    const phoneOnly = findDuplicateClusters([
      { id: "p1", name: "Alice A", email: "alice1@x.com", phone: "6195551111" },
      { id: "p2", name: "Alicia B", email: "alice2@x.com", phone: "619-555-1111" },
    ]);
    expect(phoneOnly[0].confidence).toBe("medium");

    const nameOnly = findDuplicateClusters([
      { id: "n1", name: "Bob Jones", email: "bob1@x.com", phone: "6195552222" },
      { id: "n2", name: "Bob Jones", email: "bob2@x.com", phone: "6195553333" },
    ]);
    expect(nameOnly[0].confidence).toBe("low");
  });

  it("does not flag single-token names (requires first + last)", () => {
    const clusters = findDuplicateClusters([
      { id: "s1", name: "Sarina", email: "s1@x.com", phone: "6190000001" },
      { id: "s2", name: "Sarina", email: "s2@x.com", phone: "6190000002" },
    ]);
    expect(clusters).toHaveLength(0);
  });
});

// ───────────────────────── planMerge guardrails ────────────────────────────
describe("planMerge", () => {
  const primary = { id: "b", name: "Sarina Patel", email: "sarina@realty.com", phone: "6195550001", company: "Realty One", totalOrders: 2, totalSpent: 500 };

  it("sanitizes the survivor email and keeps absorbed addresses as secondary emails", () => {
    const plan = planMerge(primary, [
      { id: "a", name: "Sarina Patel", email: "mailto:sarina@realty.com", phone: "6195550001", totalOrders: 1, totalSpent: 100 },
      { id: "c", name: "Sarina Patel", email: "sarina.patel@homes.com", phone: "6195550001", totalOrders: 3, totalSpent: 400 },
    ]);
    expect(plan.merged.email).toBe("sarina@realty.com");
    expect(plan.mergeableIds.sort()).toEqual(["a", "c"]);
    // mailto twin == primary address, so not a secondary; the homes.com address is.
    expect(plan.secondaryEmails).toContain("sarina.patel@homes.com");
    expect(plan.secondaryEmails).not.toContain("sarina@realty.com");
    expect(plan.merged.totalOrders).toBe(6);
    expect(plan.merged.totalSpent).toBe(1000);
  });

  it("blocks a registered account with a different email (never merges it away)", () => {
    const plan = planMerge(primary, [
      { id: "r", name: "Sarina Patel", email: "sarina@different.com", phone: "6195550001", hasAccount: true },
    ]);
    expect(plan.mergeableIds).toEqual([]);
    expect(plan.blocked).toHaveLength(1);
    expect(plan.blocked[0].id).toBe("r");
  });

  it("allows merging a registered account that shares the primary email", () => {
    const plan = planMerge(primary, [
      { id: "same", name: "Sarina Patel", email: "SARINA@realty.com", phone: "6195550001", hasAccount: true },
    ]);
    expect(plan.mergeableIds).toEqual(["same"]);
    expect(plan.blocked).toHaveLength(0);
  });

  it("never copies hasAccount or accessToken onto the survivor", () => {
    const plan = planMerge(primary, [
      { id: "a", name: "Sarina Patel", email: "sarina.patel@homes.com", phone: "6195550001", hasAccount: true, accessToken: "tok_secret" },
    ]);
    // the homes.com account has a different email → blocked, nothing copied
    expect(plan.blocked.map((b) => b.id)).toContain("a");
    expect(plan.merged).not.toHaveProperty("hasAccount");
    expect(plan.merged).not.toHaveProperty("accessToken");
  });
});
