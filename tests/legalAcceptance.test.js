import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  CONSENT_ACTIONS,
  issueChallenge,
  verifyChallenge,
  buildEvidence,
  recordAcceptance,
} from "../lib/legal/acceptance.js";

const SECRET = "test-secret-at-least-16-chars-long";
const H = "a".repeat(64);
const docs = [{ slug: "prohibited-content", version: 1, hash: H }];
const base = { tenantId: "T1", action: "registration", subjectId: "user@example.com", docs };

let SAVED;
beforeEach(() => {
  SAVED = process.env.LEGAL_CHALLENGE_SECRET;
  process.env.LEGAL_CHALLENGE_SECRET = SECRET;
});
afterEach(() => {
  if (SAVED === undefined) delete process.env.LEGAL_CHALLENGE_SECRET;
  else process.env.LEGAL_CHALLENGE_SECRET = SAVED;
});

describe("acceptance challenge", () => {
  it("issues and verifies a valid challenge", () => {
    const ch = issueChallenge(base);
    expect(ch).toBeTruthy();
    const v = verifyChallenge(ch.token, { tenantId: "T1", action: "registration", subjectId: "user@example.com" });
    expect(v.ok).toBe(true);
    expect(v.docs[0].hash).toBe(H);
  });

  it("fails closed with no secret", () => {
    delete process.env.LEGAL_CHALLENGE_SECRET;
    expect(issueChallenge(base)).toBeNull();
    expect(verifyChallenge("x.y", { tenantId: "T1", action: "registration", subjectId: "s" }).ok).toBe(false);
  });

  it("rejects an unknown action and malformed docs", () => {
    expect(issueChallenge({ ...base, action: "nope" })).toBeNull();
    expect(issueChallenge({ ...base, docs: [{ slug: "x", version: 1, hash: "short" }] })).toBeNull();
    expect(issueChallenge({ ...base, docs: [] })).toBeNull();
  });

  it("rejects a binding mismatch (different subject/action/tenant)", () => {
    const ch = issueChallenge(base);
    expect(verifyChallenge(ch.token, { tenantId: "T1", action: "registration", subjectId: "someone-else" }).reason).toBe("binding-mismatch");
    expect(verifyChallenge(ch.token, { tenantId: "OTHER", action: "registration", subjectId: "user@example.com" }).reason).toBe("binding-mismatch");
  });

  it("rejects an expired challenge", () => {
    const ch = issueChallenge({ ...base, now: 1000, ttlMs: 60000 });
    const v = verifyChallenge(ch.token, { tenantId: "T1", action: "registration", subjectId: "user@example.com", now: 1000 + 60001 });
    expect(v.reason).toBe("expired");
  });

  it("rejects a tampered signature", () => {
    const ch = issueChallenge(base);
    const tampered = ch.token.slice(0, -4) + "AAAA";
    const v = verifyChallenge(tampered, { tenantId: "T1", action: "registration", subjectId: "user@example.com" });
    expect(v.ok).toBe(false);
  });

  it("exposes the five consent actions", () => {
    expect(CONSENT_ACTIONS).toEqual(["registration", "subscription", "client", "service", "marketing"]);
  });
});

describe("evidence record", () => {
  it("builds an immutable evidence shape", () => {
    const e = buildEvidence({ ...base, challengeId: "c1", ip: "1.2.3.4", userAgent: "UA", method: "checkbox", acceptedAt: new Date(0) });
    expect(e.immutable).toBe(true);
    expect(e.docs[0]).toEqual({ slug: "prohibited-content", version: 1, hash: H });
    expect(e.acceptedAt).toBeInstanceOf(Date);
  });

  it("records only after a valid challenge, append-only via injected db", async () => {
    const added = [];
    const db = {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            add: async (rec) => {
              added.push(rec);
              return { id: "ev1" };
            },
          }),
        }),
      }),
    };
    const ch = issueChallenge(base);
    const res = await recordAcceptance({
      token: ch.token,
      tenantId: "T1",
      action: "registration",
      subjectId: "user@example.com",
      ip: "9.9.9.9",
      userAgent: "UA",
      db,
    });
    expect(res.ok).toBe(true);
    expect(res.id).toBe("ev1");
    expect(added).toHaveLength(1);
    expect(added[0].tenantId).toBe("T1");
    expect(added[0].immutable).toBe(true);
  });

  it("refuses to record on a bad challenge (no db write)", async () => {
    const db = { collection: () => { throw new Error("should not be called"); } };
    const res = await recordAcceptance({
      token: "bogus.token",
      tenantId: "T1",
      action: "registration",
      subjectId: "user@example.com",
      db,
    });
    expect(res.ok).toBe(false);
  });
});
