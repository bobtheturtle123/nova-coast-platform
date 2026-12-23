import { describe, it, expect, vi, beforeEach } from "vitest";

// ─────────────────────────────────────────────────────────────────────────────
// WORKSTREAM 2 — Firestore efficiency regressions
// ─────────────────────────────────────────────────────────────────────────────
// A chainable firebase-admin mock that records every terminal read (.get()),
// so we can prove the owner QC short-circuit performs ZERO Firestore reads and
// that the notifications feed count-only mode uses a single aggregation.

const reads = []; // push a tag for every .get()/.count().get()
let tenantDocData = {};   // tenants/{id} doc payload
let memberDoc = null;     // team member doc (null = not found)
let unreadCount = 0;      // aggregation count to return

// `colName` = the nearest enclosing collection name; `isDoc` = this ref points
// at a single document. A doc under "team" is a member; a doc elsewhere is the
// tenant doc. A query (.where/.limit) under "team" is a member lookup.
function makeRef({ colName = null, isDoc = false } = {}) {
  const ref = {
    doc: () => makeRef({ colName, isDoc: true }),
    collection: (name) => makeRef({ colName: name, isDoc: false }),
    where: () => makeRef({ colName, isDoc: false }),
    orderBy: () => makeRef({ colName, isDoc: false }),
    limit: () => makeRef({ colName, isDoc: false }),
    count: () => ({
      get: async () => { reads.push("count"); return { data: () => ({ count: unreadCount }) }; },
    }),
    get: async () => {
      reads.push("get");
      if (isDoc) {
        if (colName === "team") {
          return memberDoc
            ? { exists: true, id: memberDoc.id, data: () => memberDoc }
            : { exists: false, data: () => undefined };
        }
        return { exists: true, data: () => tenantDocData };
      }
      // Query result.
      if (colName === "team") {
        return memberDoc
          ? { empty: false, docs: [{ id: memberDoc.id, data: () => memberDoc }] }
          : { empty: true, docs: [] };
      }
      return { empty: true, docs: [] };
    },
  };
  return ref;
}

vi.mock("@/lib/firebase-admin", () => ({
  adminDb: { collection: (name) => makeRef({ colName: name }), collectionGroup: (name) => makeRef({ colName: name }) },
  adminAuth: {},
}));

import { resolveQcScope } from "@/lib/qcScope";

beforeEach(() => {
  reads.length = 0;
  tenantDocData = {};
  memberDoc = null;
  unreadCount = 0;
});

describe("resolveQcScope — owner short-circuit (read reduction)", () => {
  it("owner resolves to no-restrict with ZERO Firestore reads", async () => {
    const qc = await resolveQcScope({ tenantId: "t1", role: "owner", uid: "u1", email: "o@x.com" });
    expect(qc.restrict).toBe(false);
    expect(qc.role).toBe("owner");
    expect(reads.length).toBe(0); // no tenant-doc read, no member lookup
  });

  it("missing ctx returns the empty no-restrict result without reads", async () => {
    const qc = await resolveQcScope(null);
    expect(qc.restrict).toBe(false);
    expect(reads.length).toBe(0);
  });

  it("a non-owner still performs the tenant + member reads (semantics unchanged)", async () => {
    tenantDocData = { bookingConfig: { qcMode: "assign" } };
    memberDoc = { id: "m1", isQc: true, role: "photographer" };
    const qc = await resolveQcScope({ tenantId: "t1", role: "photographer", memberId: "m1" });
    expect(reads.length).toBeGreaterThan(0);   // did hit Firestore
    expect(qc.isQc).toBe(true);
    expect(qc.restrict).toBe(true);             // isQc + assign mode + not owner
    expect(qc.memberId).toBe("m1");
  });

  it("a non-owner QC in notify_all mode is NOT restricted", async () => {
    tenantDocData = { bookingConfig: { qcMode: "notify_all" } };
    memberDoc = { id: "m2", isQc: true, role: "photographer" };
    const qc = await resolveQcScope({ tenantId: "t1", role: "photographer", memberId: "m2" });
    expect(qc.isQc).toBe(true);
    expect(qc.restrict).toBe(false);
  });
});

describe("notifications feed — count-only aggregation mode", () => {
  it("?countOnly=1 returns the unread aggregation and reads 0 documents", async () => {
    unreadCount = 7;
    const { GET } = await import("@/app/api/dashboard/notifications/feed/route");
    // Stub auth on the mocked module.
    const fa = await import("@/lib/firebase-admin");
    fa.adminAuth.verifyIdToken = vi.fn(async () => ({ tenantId: "t1" }));

    const req = new Request("https://x.test/api/dashboard/notifications/feed?countOnly=1", {
      headers: { Authorization: "Bearer tok" },
    });
    const res = await GET(req);
    const body = await res.json();
    expect(body).toEqual({ unread: 7 });
    expect(reads).toContain("count");
    expect(reads).not.toContain("get"); // never pulled the 30-doc feed
  });

  it("without countOnly the full feed path is used (orderBy/limit get)", async () => {
    const { GET } = await import("@/app/api/dashboard/notifications/feed/route");
    const fa = await import("@/lib/firebase-admin");
    fa.adminAuth.verifyIdToken = vi.fn(async () => ({ tenantId: "t1" }));

    const req = new Request("https://x.test/api/dashboard/notifications/feed", {
      headers: { Authorization: "Bearer tok" },
    });
    const res = await GET(req);
    const body = await res.json();
    expect(body).toHaveProperty("items");
    expect(body).toHaveProperty("unread");
    expect(reads).toContain("get");
  });
});
