import { describe, it, expect, vi, beforeEach } from "vitest";

// ───────────────────────── Configurable firebase-admin mock ─────────────────
// resolveAdmin/isSuperAdminVerified read tokens via adminAuth.verifyIdToken and
// documents via adminDb.collection(name).doc(id).get(). We back both with a
// mutable in-memory store the tests drive. No real credentials needed.
const store = {
  tokens: new Map(),   // token -> decoded | throws if missing
  docs: new Map(),     // `${collection}/${id}` -> data | undefined
};
function setDoc(collection, id, data) { store.docs.set(`${collection}/${id}`, data); }

vi.mock("@/lib/firebase-admin", () => ({
  adminAuth: {
    verifyIdToken: async (token) => {
      if (!store.tokens.has(token)) throw new Error("invalid token");
      return store.tokens.get(token);
    },
  },
  adminDb: {
    collection: (name) => ({
      doc: (id) => ({
        get: async () => {
          const data = store.docs.get(`${name}/${id}`);
          return { exists: data !== undefined, id, data: () => data };
        },
        set: async () => {},
      }),
      where: () => ({ where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }), limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
  },
}));

import {
  ROLES, CAPS, effectiveCaps, roleCan, defaultCapsForRole,
  sanitizeOverrides, isAssignableRole, RESERVED_CAPS, isReservedCap,
} from "@/lib/adminRoles";
import { requireAdmin } from "@/lib/superadmin";

function reqWith(token) {
  return { headers: { get: (h) => (h === "Authorization" ? `Bearer ${token}` : null) } };
}
const farFuture = () => ({ verifiedUntil: new Date(Date.now() + 3600_000).toISOString() });

beforeEach(() => {
  store.tokens.clear();
  store.docs.clear();
  process.env.SUPERADMIN_EMAILS = "";
  process.env.SUPERADMIN_UIDS = "";
});

// ─────────────────────────────── Matrix correctness ─────────────────────────
describe("role → capability matrix", () => {
  it("owner gets every capability, including reserved ones", () => {
    const caps = effectiveCaps(ROLES.OWNER, {});
    for (const rc of RESERVED_CAPS) expect(caps.has(rc)).toBe(true);
    expect(caps.has(CAPS.FINANCE_RECONCILE)).toBe(true);
    expect(caps.has(CAPS.ADMINS_MANAGE)).toBe(true);
    expect(caps.has(CAPS.DESTRUCTIVE)).toBe(true);
  });

  it("platform admin: tenant writes + finances view-only, NO reserved", () => {
    expect(roleCan(ROLES.ADMIN, CAPS.TENANTS_EDIT)).toBe(true);
    expect(roleCan(ROLES.ADMIN, CAPS.FINANCE_VIEW)).toBe(true);
    expect(roleCan(ROLES.ADMIN, CAPS.FINANCE_CONFIG_EDIT)).toBe(false);
    expect(roleCan(ROLES.ADMIN, CAPS.FINANCE_RECONCILE)).toBe(false);
    expect(roleCan(ROLES.ADMIN, CAPS.ADMINS_MANAGE)).toBe(false);
  });

  it("tech support: troubleshoot, but NO finance of any kind", () => {
    expect(roleCan(ROLES.SUPPORT, CAPS.SUPPORT_VIEW)).toBe(true);
    expect(roleCan(ROLES.SUPPORT, CAPS.DIAGNOSTICS_VIEW)).toBe(true);
    expect(roleCan(ROLES.SUPPORT, CAPS.TENANTS_VIEW)).toBe(true);
    expect(roleCan(ROLES.SUPPORT, CAPS.TENANTS_EDIT)).toBe(false);
    expect(roleCan(ROLES.SUPPORT, CAPS.FINANCE_VIEW)).toBe(false);
    expect(roleCan(ROLES.SUPPORT, CAPS.FINANCE_RECONCILE)).toBe(false);
  });

  it("finance admin: sees finances + edits cost assumptions, but no money moves and no tenant edits", () => {
    expect(roleCan(ROLES.FINANCE, CAPS.FINANCE_VIEW)).toBe(true);
    expect(roleCan(ROLES.FINANCE, CAPS.FINANCE_CONFIG_EDIT)).toBe(true);
    expect(roleCan(ROLES.FINANCE, CAPS.FINANCE_RECONCILE)).toBe(false);
    expect(roleCan(ROLES.FINANCE, CAPS.TENANTS_EDIT)).toBe(false);
    expect(roleCan(ROLES.FINANCE, CAPS.SUPPORT_VIEW)).toBe(false);
  });

  it("read-only auditor: can view, can never write anything", () => {
    expect(roleCan(ROLES.AUDITOR, CAPS.FINANCE_VIEW)).toBe(true);
    expect(roleCan(ROLES.AUDITOR, CAPS.AUDIT_VIEW)).toBe(true);
    expect(roleCan(ROLES.AUDITOR, CAPS.TENANTS_EDIT)).toBe(false);
    expect(roleCan(ROLES.AUDITOR, CAPS.FINANCE_CONFIG_EDIT)).toBe(false);
    expect(roleCan(ROLES.AUDITOR, CAPS.FINANCE_RECONCILE)).toBe(false);
  });
});

// ─────────────────────────── Reserved caps are un-escalatable ───────────────
describe("reserved capabilities cannot be granted to non-owners", () => {
  for (const cap of [CAPS.FINANCE_RECONCILE, CAPS.ADMINS_MANAGE, CAPS.DESTRUCTIVE]) {
    it(`override {${cap}:true} does NOT grant it to a non-owner`, () => {
      for (const role of [ROLES.ADMIN, ROLES.SUPPORT, ROLES.FINANCE, ROLES.AUDITOR]) {
        expect(roleCan(role, cap, { [cap]: true })).toBe(false);
      }
    });
    it(`isReservedCap(${cap}) is true`, () => expect(isReservedCap(cap)).toBe(true));
  }

  it("sanitizeOverrides strips reserved caps entirely", () => {
    const clean = sanitizeOverrides({ [CAPS.ADMINS_MANAGE]: true, [CAPS.TENANTS_VIEW]: false, [CAPS.FINANCE_VIEW]: true });
    expect(clean[CAPS.ADMINS_MANAGE]).toBeUndefined();
    expect(clean[CAPS.TENANTS_VIEW]).toBe(false);
    expect(clean[CAPS.FINANCE_VIEW]).toBe(true);
  });
});

// ─────────────────────────────── Overrides semantics ────────────────────────
describe("custom permission overrides", () => {
  it("explicit deny removes a role default", () => {
    expect(roleCan(ROLES.ADMIN, CAPS.FINANCE_VIEW)).toBe(true);
    expect(roleCan(ROLES.ADMIN, CAPS.FINANCE_VIEW, { [CAPS.FINANCE_VIEW]: false })).toBe(false);
  });
  it("explicit allow widens a non-reserved cap", () => {
    expect(roleCan(ROLES.SUPPORT, CAPS.FINANCE_VIEW)).toBe(false);
    expect(roleCan(ROLES.SUPPORT, CAPS.FINANCE_VIEW, { [CAPS.FINANCE_VIEW]: true })).toBe(true);
  });
  it("owner ignores overrides entirely", () => {
    expect(roleCan(ROLES.OWNER, CAPS.FINANCE_RECONCILE, { [CAPS.FINANCE_RECONCILE]: false })).toBe(true);
  });
  it("owner is not assignable; the four staff roles are", () => {
    expect(isAssignableRole(ROLES.OWNER)).toBe(false);
    for (const r of [ROLES.ADMIN, ROLES.SUPPORT, ROLES.FINANCE, ROLES.AUDITOR]) expect(isAssignableRole(r)).toBe(true);
  });
});

// ─────────────────────────── requireAdmin enforcement order ─────────────────
describe("requireAdmin end-to-end", () => {
  it("401 when unauthenticated", async () => {
    const gate = await requireAdmin(reqWith("nope"), CAPS.FINANCE_VIEW);
    expect(gate.ok).toBe(false);
    expect(gate.response.status).toBe(401);
  });

  it("owner (built-in email) passes any capability with 2FA", async () => {
    store.tokens.set("owner", { uid: "owner-uid", email: "complexdesign123@gmail.com" });
    setDoc("superadminMfa", "owner-uid", farFuture());
    const gate = await requireAdmin(reqWith("owner"), CAPS.FINANCE_RECONCILE);
    expect(gate.ok).toBe(true);
    expect(gate.admin.isOwner).toBe(true);
  });

  it("owner without a 2FA session is blocked (401 two-step required)", async () => {
    store.tokens.set("owner", { uid: "owner-uid", email: "complexdesign123@gmail.com" });
    const gate = await requireAdmin(reqWith("owner"), CAPS.FINANCE_VIEW);
    expect(gate.ok).toBe(false);
    expect(gate.response.status).toBe(401);
  });

  it("managed support admin: allowed for support.view, 403 for finance.view", async () => {
    store.tokens.set("sup", { uid: "sup-uid", email: "support@acme.com" });
    setDoc("_platformAdmins", "sup-uid", { uid: "sup-uid", email: "support@acme.com", role: ROLES.SUPPORT, status: "active", customPermissions: {} });
    setDoc("superadminMfa", "sup-uid", farFuture());
    expect((await requireAdmin(reqWith("sup"), CAPS.SUPPORT_VIEW)).ok).toBe(true);
    const denied = await requireAdmin(reqWith("sup"), CAPS.FINANCE_VIEW);
    expect(denied.ok).toBe(false);
    expect(denied.response.status).toBe(403);
  });

  it("finance admin: 403 on reconcile and on tenants.edit", async () => {
    store.tokens.set("fin", { uid: "fin-uid", email: "finance@acme.com" });
    setDoc("_platformAdmins", "fin-uid", { uid: "fin-uid", email: "finance@acme.com", role: ROLES.FINANCE, status: "active", customPermissions: {} });
    setDoc("superadminMfa", "fin-uid", farFuture());
    expect((await requireAdmin(reqWith("fin"), CAPS.FINANCE_VIEW)).ok).toBe(true);
    expect((await requireAdmin(reqWith("fin"), CAPS.FINANCE_RECONCILE)).response.status).toBe(403);
    expect((await requireAdmin(reqWith("fin"), CAPS.TENANTS_EDIT)).response.status).toBe(403);
  });

  it("suspended admin is blocked with 403 even with a valid 2FA session", async () => {
    store.tokens.set("sus", { uid: "sus-uid", email: "ex@acme.com" });
    setDoc("_platformAdmins", "sus-uid", { uid: "sus-uid", email: "ex@acme.com", role: ROLES.ADMIN, status: "suspended", customPermissions: {} });
    setDoc("superadminMfa", "sus-uid", farFuture());
    const gate = await requireAdmin(reqWith("sus"), CAPS.TENANTS_VIEW);
    expect(gate.ok).toBe(false);
    expect(gate.response.status).toBe(403);
  });

  it("an override granting a reserved cap still cannot pass requireAdmin", async () => {
    store.tokens.set("adm", { uid: "adm-uid", email: "admin@acme.com" });
    setDoc("_platformAdmins", "adm-uid", { uid: "adm-uid", email: "admin@acme.com", role: ROLES.ADMIN, status: "active", customPermissions: { [CAPS.ADMINS_MANAGE]: true, [CAPS.FINANCE_RECONCILE]: true } });
    setDoc("superadminMfa", "adm-uid", farFuture());
    expect((await requireAdmin(reqWith("adm"), CAPS.ADMINS_MANAGE)).response.status).toBe(403);
    expect((await requireAdmin(reqWith("adm"), CAPS.FINANCE_RECONCILE)).response.status).toBe(403);
  });
});
