import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { memberCanViewPricing, isOwnerEmail } from "@/lib/pricingVisibility";
import { sendBookingCreatedNotifications } from "@/lib/email";

// ─────────────────────────────────────────────────────────────────────────────
// Regression: financial data must NEVER reach a recipient who lacks the existing
// canViewRevenue permission — across HTML, plain text, subject and the .ics
// calendar attachment. Clients (the payers) always see their own figures.
// ─────────────────────────────────────────────────────────────────────────────

describe("memberCanViewPricing (pure predicate over existing role model)", () => {
  it("owner and admin can view pricing", () => {
    expect(memberCanViewPricing({ role: "owner" })).toBe(true);
    expect(memberCanViewPricing({ role: "admin" })).toBe(true);
  });
  it("photographer cannot (no canViewRevenue by default)", () => {
    expect(memberCanViewPricing({ role: "photographer" })).toBe(false);
    expect(memberCanViewPricing({ role: "photographer", permissions: {} })).toBe(false);
  });
  it("manager cannot by default", () => {
    expect(memberCanViewPricing({ role: "manager", permissions: { canViewRevenue: false } })).toBe(false);
  });
  it("custom member can ONLY when explicitly granted canViewRevenue", () => {
    expect(memberCanViewPricing({ role: "custom", permissions: { canViewRevenue: true } })).toBe(true);
    expect(memberCanViewPricing({ role: "custom", permissions: { canViewListings: true } })).toBe(false);
  });
  it("unknown / empty member is denied", () => {
    expect(memberCanViewPricing(null)).toBe(false);
    expect(memberCanViewPricing({})).toBe(false);
  });
});

describe("isOwnerEmail", () => {
  const tenant = { ownerEmail: "Owner@Biz.com", branding: { email: "hello@biz.com" } };
  it("matches owner/billing addresses case-insensitively", () => {
    expect(isOwnerEmail(tenant, "owner@biz.com")).toBe(true);
    expect(isOwnerEmail(tenant, "HELLO@biz.com")).toBe(true);
  });
  it("rejects anyone else", () => {
    expect(isOwnerEmail(tenant, "photog@biz.com")).toBe(false);
    expect(isOwnerEmail(tenant, "")).toBe(false);
  });
});

const MONEY = /\$\s?\d|[0-9]\s?(?:dollars|usd)|\bTotal\b/i;

const tenant = {
  id: "t_1",
  slug: "biz",
  businessName: "Test Studio",
  ownerEmail: "owner@biz.com",
  email: "owner@biz.com",
  branding: { businessName: "Test Studio", primaryColor: "#2563eb", email: "owner@biz.com" },
  bookingConfig: { availability: { defaultDuration: 120 } },
};

const booking = {
  id: "abc123def456ghi789",
  clientName: "Pat Client",
  clientEmail: "pat@client.com",
  clientPhone: "555-0101",
  fullAddress: "99 Market St, Springfield",
  preferredDate: "2027-03-10",
  preferredTime: "13:00",
  totalPrice: 1450,
  depositAmount: 500,
  packageName: "Premium",
  serviceNames: ["Drone"],
  addonNames: ["Twilight"],
  propertyType: "single-family",
  squareFootage: 2800,
  notes: "Lockbox code 1234. Agreed price was $1,450 for everything.",
  photographerEmail: "photog@biz.com",
  photographerName: "Sam Shooter",
};

function decodeIcs(att) {
  if (!att || !att.length) return "";
  return Buffer.from(att[0].content, "base64").toString("utf8");
}

async function run(canViewPricingFn) {
  const sink = [];
  globalThis.__EMAIL_PREVIEW_SINK = sink;
  try {
    await sendBookingCreatedNotifications({ booking, tenant, adminEmail: tenant.email, canViewPricingFn });
  } finally {
    delete globalThis.__EMAIL_PREVIEW_SINK;
  }
  const find = (re) => sink.find((p) => re.test(String(p.subject)));
  return {
    client: find(/booked|confirmed/i),
    photographer: sink.find((p) => /assigned/i.test(p.subject)),
    admin: sink.find((p) => /new booking/i.test(p.subject)),
  };
}

describe("sendBookingCreatedNotifications pricing isolation", () => {
  beforeEach(() => { delete globalThis.__EMAIL_PREVIEW_SINK; });
  afterEach(() => { delete globalThis.__EMAIL_PREVIEW_SINK; });

  it("a photographer WITHOUT pricing permission receives NO financial data anywhere", async () => {
    // Deny everyone except the owner (admin) — the real resolver would deny a
    // photographer team member with canViewRevenue=false.
    const resolver = async (_t, email) => String(email).toLowerCase() === "owner@biz.com";
    const { photographer } = await run(resolver);
    expect(photographer).toBeTruthy();

    // HTML + subject + derived text must be price-free.
    expect(MONEY.test(photographer.html)).toBe(false);
    expect(MONEY.test(photographer.subject)).toBe(false);
    // Price typed into the notes is redacted, not echoed.
    expect(photographer.html).not.toContain("$1,450");
    expect(photographer.html).toContain("[hidden]");
    // Calendar attachment carries no price either.
    expect(MONEY.test(decodeIcs(photographer.attachments))).toBe(false);
    // Job details the photographer DOES need are still present.
    expect(photographer.html).toContain("Premium");       // package name
    expect(photographer.html).toContain("99 Market St");   // address
  });

  it("a photographer WITH pricing permission does receive the total", async () => {
    const resolver = async () => true; // grant everyone
    const { photographer } = await run(resolver);
    expect(photographer.html).toContain("$1,450");
  });

  it("the client always sees their own total regardless of internal permissions", async () => {
    const resolver = async (_t, email) => String(email).toLowerCase() === "owner@biz.com";
    const { client } = await run(resolver);
    expect(client.html).toContain("$1,450.00");
  });

  it("the owner/admin notification shows pricing; the shared .ics never does", async () => {
    const resolver = async (_t, email) => String(email).toLowerCase() === "owner@biz.com";
    const { admin } = await run(resolver);
    expect(admin.html).toContain("$1,450");
    // The shared appointment invite (attached to client + admin) is price-free.
    expect(MONEY.test(decodeIcs(admin.attachments))).toBe(false);
  });
});
