import { describe, it, expect, vi, beforeEach } from "vitest";

// ───────────────────────── In-memory firebase-admin mock ─────────────────────
// A tiny Firestore stand-in that supports the exact call chains tenantLifecycle
// uses: collection().doc().get()/set()/delete(), nested subcollections with
// limit()/count(), collectionGroup().where().limit(), recursiveDelete(), and
// adminAuth.deleteUser(). Tests drive it through the `store` object below.
const store = {
  tenants: new Map(),      // tenantId -> tenant data
  team: new Map(),         // tenantId -> [ members ]
  bookings: new Map(),     // tenantId -> [ bookings ]
  owners: new Map(),       // uid -> tenantId (tenantOwners guard)
  archive: new Map(),      // _purgedTenantArchive
  writes: [],              // every set() captured: { path, data, merge }
  deletedAuthUsers: [],    // uids passed to adminAuth.deleteUser
  recursiveDeleted: [],    // tenant refs recursively deleted
};

// Helpers are function DECLARATIONS so they are hoisted and safe to reference
// from the hoisted vi.mock factory. They close over `store` lazily (only touched
// when a method actually runs, by which time `store` is initialized).
function emptySnap() { return { empty: true, size: 0, docs: [], data: () => ({ count: 0 }) }; }
function listSnap(arr) {
  const docs = (arr || []).map((d, i) => ({ id: d.id || `doc${i}`, data: () => d }));
  return { empty: docs.length === 0, size: docs.length, docs, data: () => ({ count: docs.length }) };
}
function subcollection(tenantId, name) {
  const get = async () => {
    if (name === "team") return listSnap(store.team.get(tenantId) || []);
    if (name === "bookings") return listSnap(store.bookings.get(tenantId) || []);
    return emptySnap();
  };
  const chain = {
    limit: () => chain,
    where: () => chain,
    get,
    count: () => ({ get: async () => { const s = await get(); return { data: () => ({ count: s.size }) }; } }),
  };
  return chain;
}
function tenantDocRef(tenantId) {
  return {
    __tenantId: tenantId,
    get: async () => {
      const data = store.tenants.get(tenantId);
      return { exists: data !== undefined, id: tenantId, data: () => data };
    },
    set: async (data, opts) => {
      store.writes.push({ path: `tenants/${tenantId}`, data, merge: !!opts?.merge });
      const prev = store.tenants.get(tenantId) || {};
      store.tenants.set(tenantId, { ...prev, ...data, account: { ...(prev.account || {}), ...(data.account || {}) } });
    },
    delete: async () => { store.tenants.delete(tenantId); },
    collection: (name) => subcollection(tenantId, name),
  };
}
function makeAdminDb() {
  return {
    collection: (name) => ({
      doc: (id) => {
        if (name === "tenants") return tenantDocRef(id);
        return {
          get: async () => ({ exists: false, id, data: () => undefined }),
          set: async (data, opts) => { store.writes.push({ path: `${name}/${id}`, data, merge: !!opts?.merge }); if (name === "_purgedTenantArchive") store.archive.set(id, data); },
          delete: async () => { if (name === "tenantOwners") store.owners.delete(id); },
        };
      },
      where: (field, _op, value) => ({
        limit: () => ({
          get: async () => {
            if (name === "tenants" && field === "ownerUid") {
              const rows = [];
              for (const [tid, t] of store.tenants) if (t.ownerUid === value) rows.push({ id: tid, ...t });
              return listSnap(rows);
            }
            return emptySnap();
          },
        }),
      }),
    }),
    collectionGroup: (name) => ({
      where: (field, _op, value) => ({
        limit: () => ({
          get: async () => {
            if (name === "team" && field === "uid") {
              const docs = [];
              for (const [tid, members] of store.team) {
                for (const m of members || []) {
                  if (m.uid === value) docs.push({ ref: { parent: { parent: { id: tid } } }, data: () => m });
                }
              }
              return { empty: docs.length === 0, size: docs.length, docs };
            }
            return emptySnap();
          },
        }),
      }),
    }),
    recursiveDelete: async (ref) => { store.recursiveDeleted.push(ref.__tenantId); store.tenants.delete(ref.__tenantId); },
  };
}
function makeAdminAuth() {
  return { deleteUser: async (uid) => { store.deletedAuthUsers.push(uid); } };
}

vi.mock("@/lib/firebase-admin", () => ({ adminDb: makeAdminDb(), adminAuth: makeAdminAuth() }));
vi.mock("firebase-admin/firestore", () => ({ FieldValue: { serverTimestamp: () => "ts", delete: () => "del" } }));
vi.mock("@/lib/auditLog", () => ({ logAdminAction: vi.fn(async () => {}) }));
// R2 unconfigured in tests — purge must skip R2 cleanly, never throw.
vi.mock("@/lib/r2", () => ({
  r2Configured: () => false,
  scanTenantR2: async () => { throw new Error("not configured"); },
  deleteTenantR2Objects: async () => ({ deleted: 0, byPrefix: {} }),
  tenantR2Prefixes: (id) => [`galleries/${id}/`, `previews/${id}/`, `gallery-zips/${id}/`],
}));

import {
  classifyTenant, archiveTenant, suspendTenant, restoreTenant,
  computePurgeDryRun, assertPurgeAllowed, purgeConfirmationPhrase, purgeTenant,
} from "@/lib/tenantLifecycle";
import { ACCOUNT_STATE, SOFT_DELETE_WINDOW_DAYS } from "@/lib/accountClassification";
import { logAdminAction } from "@/lib/auditLog";

const PROD_TENANT_ID = "JGCgGm6SBcf40Y5oIKUg";
const DAY = 24 * 60 * 60 * 1000;
const actor = { uid: "owner-uid", email: "complexdesign123@gmail.com", isOwner: true };

beforeEach(() => {
  store.tenants.clear(); store.team.clear(); store.bookings.clear();
  store.owners.clear(); store.archive.clear();
  store.writes = []; store.deletedAuthUsers = []; store.recursiveDeleted = [];
  vi.clearAllMocks();
});

// ─────────────────────────── Classification (metadata only) ────────────────
describe("classifyTenant", () => {
  it("writes ONLY account.* fields and audits", async () => {
    store.tenants.set("t1", { id: "t1", businessName: "Acme", ownerUid: "u1" });
    const out = await classifyTenant("t1", { classification: "demo", complimentary: true }, actor, null);
    expect(out.ok).toBe(true);
    const w = store.writes.find((w) => w.path === "tenants/t1");
    expect(Object.keys(w.data)).toEqual(["account"]); // nothing outside account touched
    expect(w.data.account.classification).toBe("demo");
    expect(w.data.account.complimentary).toBe(true);
    expect(logAdminAction).toHaveBeenCalled();
  });
  it("rejects an invalid classification", async () => {
    store.tenants.set("t1", { id: "t1" });
    const out = await classifyTenant("t1", { classification: "garbage" }, actor, null);
    expect(out.ok).toBe(false);
  });
});

// ─────────────────────────── Protected-deletion prevention ─────────────────
describe("state changes refuse protected accounts", () => {
  it("archive/suspend both refuse the production tenant", async () => {
    store.tenants.set(PROD_TENANT_ID, { id: PROD_TENANT_ID, businessName: "Nova Coast Media" });
    expect((await archiveTenant(PROD_TENANT_ID, actor, null)).ok).toBe(false);
    expect((await suspendTenant(PROD_TENANT_ID, actor, null)).ok).toBe(false);
    // and nothing was written to the protected tenant
    expect(store.writes.find((w) => w.path === `tenants/${PROD_TENANT_ID}`)).toBeUndefined();
  });
});

// ─────────────────────────── Archive → restore round trip ──────────────────
describe("archive then restore", () => {
  it("archive sets state archived + archivedAt; restore clears it", async () => {
    store.tenants.set("t2", { id: "t2", businessName: "Legacy", ownerUid: "u2" });
    const arch = await archiveTenant("t2", actor, null);
    expect(arch.ok).toBe(true);
    expect(arch.account.state).toBe(ACCOUNT_STATE.ARCHIVED);
    expect(arch.account.archivedAt).toBeTruthy();

    const rest = await restoreTenant("t2", actor, null);
    expect(rest.ok).toBe(true);
    expect(rest.account.state).toBe(ACCOUNT_STATE.ACTIVE);
    expect(rest.account.archivedAt).toBe(null);
  });
});

// ─────────────────────────── Confirmation phrase ───────────────────────────
describe("purgeConfirmationPhrase", () => {
  it("is DELETE <businessName>", () => {
    expect(purgeConfirmationPhrase({ businessName: "Acme", id: "t1" })).toBe("DELETE Acme");
    expect(purgeConfirmationPhrase({ id: "t1" })).toBe("DELETE t1");
  });
});

// ─────────────────────────── Dry-run blockers ──────────────────────────────
describe("computePurgeDryRun blocker enforcement", () => {
  it("an active, non-archived tenant is blocked (not_archived)", async () => {
    store.tenants.set("t3", { id: "t3", businessName: "Active", ownerUid: "u3" });
    const dr = await computePurgeDryRun("t3");
    expect(dr.ok).toBe(true);
    expect(dr.canPurge).toBe(false);
    expect(dr.blockers.map((b) => b.code)).toContain("not_archived");
  });

  it("the protected tenant is always blocked", async () => {
    store.tenants.set(PROD_TENANT_ID, { id: PROD_TENANT_ID, businessName: "Nova", ownerUid: "u0" });
    const dr = await computePurgeDryRun(PROD_TENANT_ID);
    expect(dr.protected).toBe(true);
    expect(dr.blockers.map((b) => b.code)).toContain("protected");
  });

  it("assertPurgeAllowed throws, carrying blockers, when blocked", async () => {
    store.tenants.set("t3", { id: "t3", businessName: "Active", ownerUid: "u3" });
    const dr = await computePurgeDryRun("t3");
    let err;
    try { assertPurgeAllowed(dr); } catch (e) { err = e; }
    expect(err).toBeDefined();
    expect(err.blockers.length).toBeGreaterThan(0);
  });
});

// ─────────────────────────── Purge executor gating ─────────────────────────
describe("purgeTenant — gated executor", () => {
  it("refuses a mismatched confirmation phrase (and deletes nothing)", async () => {
    store.tenants.set("t4", { id: "t4", businessName: "Acme", ownerUid: "u4" });
    const out = await purgeTenant({ tenantId: "t4", actor, confirmation: "DELETE Wrong" });
    expect(out.ok).toBe(false);
    expect(store.recursiveDeleted).toEqual([]);
    expect(store.tenants.has("t4")).toBe(true);
  });

  it("refuses when blockers exist even with a correct confirmation", async () => {
    store.tenants.set("t5", { id: "t5", businessName: "Acme", ownerUid: "u5" }); // active, not archived
    const out = await purgeTenant({ tenantId: "t5", actor, confirmation: "DELETE Acme" });
    expect(out.ok).toBe(false);
    expect(out.blockers.map((b) => b.code)).toContain("not_archived");
    expect(store.recursiveDeleted).toEqual([]);
    expect(store.tenants.has("t5")).toBe(true);
  });

  it("refuses the protected tenant outright", async () => {
    store.tenants.set(PROD_TENANT_ID, { id: PROD_TENANT_ID, businessName: "Nova Coast Media", account: { state: "archived", archivedAt: new Date(Date.now() - 60 * DAY).toISOString() } });
    const out = await purgeTenant({ tenantId: PROD_TENANT_ID, actor, confirmation: "DELETE Nova Coast Media" });
    expect(out.ok).toBe(false);
    expect(store.recursiveDeleted).toEqual([]);
  });

  it("a tenant with any shared user is blocked (shared users can never be purge-deleted)", async () => {
    const archivedAt = new Date(Date.now() - (SOFT_DELETE_WINDOW_DAYS + 5) * DAY).toISOString();
    store.tenants.set("t6s", { id: "t6s", businessName: "Shared", ownerUid: "owner6s", subscriptionStatus: "canceled", account: { state: "archived", archivedAt } });
    store.team.set("t6s", [{ id: "m2", uid: "shared-uid", email: "shared@a.com" }]);
    store.team.set("tX", [{ id: "mX", uid: "shared-uid", email: "shared@a.com" }]); // same uid on another tenant
    const dr = await computePurgeDryRun("t6s");
    expect(dr.users.shared).toBe(1);
    expect(dr.canPurge).toBe(false);
    expect(dr.blockers.map((b) => b.code)).toContain("shared_resources");
    // And the executor refuses, deleting no auth users.
    const out = await purgeTenant({ tenantId: "t6s", actor, confirmation: "DELETE Shared", dryRun: dr });
    expect(out.ok).toBe(false);
    expect(store.deletedAuthUsers).toEqual([]);
  });

  it("when fully clear: preserves financials, deletes subtree, deletes exclusive auth users, audits", async () => {
    // A tenant archived long past the recovery window, no sub, no balance, resolved owner,
    // and only tenant-EXCLUSIVE members (no shared resources → passes the gate).
    const archivedAt = new Date(Date.now() - (SOFT_DELETE_WINDOW_DAYS + 5) * DAY).toISOString();
    store.tenants.set("t6", {
      id: "t6", businessName: "Purgeable", ownerUid: "owner6",
      subscriptionStatus: "canceled", stripeCustomerId: "cus_123",
      account: { state: "archived", archivedAt },
    });
    store.team.set("t6", [
      { id: "m1", uid: "excl-uid-1", email: "a@a.com" },
      { id: "m2", uid: "excl-uid-2", email: "b@a.com" },
    ]);
    store.owners.set("owner6", "t6");

    const dr = await computePurgeDryRun("t6");
    expect(dr.canPurge).toBe(true);
    expect(dr.users.exclusive).toBe(2);
    expect(dr.users.shared).toBe(0);

    const out = await purgeTenant({ tenantId: "t6", actor, confirmation: "DELETE Purgeable", dryRun: dr });
    expect(out.ok).toBe(true);
    expect(out.deleted.firestore).toBe(true);
    expect(store.recursiveDeleted).toContain("t6");
    // Financial archive preserved with Stripe id.
    expect(store.archive.get("t6")?.stripeCustomerId).toBe("cus_123");
    // Both exclusive users deleted.
    expect(out.deleted.authUsers).toBe(2);
    expect(store.deletedAuthUsers).toEqual(expect.arrayContaining(["excl-uid-1", "excl-uid-2"]));
    // Audited.
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: "account.purge" }));
  });
});
