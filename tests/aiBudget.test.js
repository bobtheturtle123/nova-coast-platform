import { describe, it, expect, vi, beforeEach } from "vitest";

// ───────────────────────── In-memory firebase-admin mock ─────────────────────
// Supports exactly the chains lib/aiBudget uses:
//   collection().doc().collection().doc(), collection().doc(),
//   runTransaction(fn){ tx.get(ref) / tx.set(ref,data,{merge}) },
//   ref.set(data,{merge}) with FieldValue.increment(n) sentinels.
// Built inside vi.hoisted so both the mock factory and the tests share one
// store + adminDb reference.
const { store, adminDb } = vi.hoisted(() => {
  const store = new Map();
  function applySet(path, data, opts) {
    const prev = (opts && opts.merge && store.get(path)) || {};
    const next = { ...prev };
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object" && "__inc" in v) {
        next[k] = (Number(next[k]) || 0) + v.__inc;
      } else {
        next[k] = v;
      }
    }
    store.set(path, next);
  }
  function docRef(path) {
    return {
      __doc: true,
      path,
      collection: (n) => colRef(`${path}/${n}`),
      set: async (data, opts) => applySet(path, data, opts),
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
    };
  }
  function colRef(path) {
    return { __col: true, path, doc: (id) => docRef(`${path}/${id}`) };
  }
  const adminDb = {
    collection: (n) => colRef(n),
    runTransaction: async (fn) => {
      const tx = {
        get: async (ref) => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
        set: (ref, data, opts) => applySet(ref.path, data, opts),
      };
      return fn(tx);
    },
  };
  return { store, adminDb };
});

vi.mock("@/lib/firebase-admin", () => ({ adminDb, adminAuth: {} }));
vi.mock("firebase-admin/firestore", () => ({ FieldValue: { increment: (n) => ({ __inc: n }) } }));

// getTenantById is only hit when ctx has neither bucket nor plan.
const getTenantById = vi.fn(async (id) => ({ id, subscriptionPlan: "studio" }));
vi.mock("@/lib/tenants", () => ({ getTenantById: (id) => getTenantById(id) }));

import {
  getAiLimits,
  getGlobalBudgetCents,
  getTokenCaps,
  estimateInputTokens,
  estimateCostCents,
  estimateMaxReserveCents,
  resolveBucket,
  reserveAiBudget,
  reconcileAiBudget,
  releaseAiBudget,
  AiBudgetError,
  isAiBudgetError,
} from "@/lib/aiBudget";

const WIN = "209901"; // fixed window via env so tests are deterministic
process.env.AI_BUDGET_WINDOW = WIN;

function tPath(tid) { return `tenants/${tid}/aiUsage/${WIN}`; }
const GPATH = `platform/aiBudget-${WIN}`;

beforeEach(() => {
  store.clear();
  getTenantById.mockClear();
});

describe("getAiLimits — per-plan defaults (requests + $ → cents)", () => {
  it("matches the spec for every paid plan", () => {
    expect(getAiLimits("solo")).toEqual({ requests: 50, costCents: 100 });
    expect(getAiLimits("studio")).toEqual({ requests: 150, costCents: 300 });
    expect(getAiLimits("pro")).toEqual({ requests: 300, costCents: 500 });
    expect(getAiLimits("scale")).toEqual({ requests: 600, costCents: 1000 });
  });
  it("uses conservative buckets for free/trial and generous-but-bounded internal", () => {
    expect(getAiLimits("free").requests).toBe(20);
    expect(getAiLimits("trial").requests).toBe(40);
    expect(getAiLimits("internal").requests).toBe(2000);
    expect(getAiLimits("complimentary").requests).toBe(2000);
  });
  it("defaults an unknown bucket to the most conservative (free)", () => {
    expect(getAiLimits("nonsense")).toEqual(getAiLimits("free"));
  });
  it("global prelaunch budget defaults to $25", () => {
    expect(getGlobalBudgetCents()).toBe(2500);
  });
});

describe("resolveBucket", () => {
  it("honors an explicit bucket override", async () => {
    expect(await resolveBucket({ bucket: "scale" })).toBe("scale");
    expect(getTenantById).not.toHaveBeenCalled();
  });
  it("maps paid plans to their own bucket", async () => {
    expect(await resolveBucket({ plan: "pro" })).toBe("pro");
  });
  it("maps the lifetime unlimited plan to the internal bucket", async () => {
    expect(await resolveBucket({ plan: "unlimited" })).toBe("internal");
  });
  it("defaults unknown/anonymous to free", async () => {
    expect(await resolveBucket({})).toBe("free");
    expect(await resolveBucket({ tenantId: "anon" })).toBe("free");
  });
  it("reads the tenant only when plan/bucket are absent", async () => {
    expect(await resolveBucket({ tenantId: "abc" })).toBe("studio");
    expect(getTenantById).toHaveBeenCalledWith("abc");
  });
  it("resolves the fee-exempt owner tenant to internal (never limited as free)", async () => {
    getTenantById.mockResolvedValueOnce({ id: "JGCgGm6SBcf40Y5oIKUg" });
    expect(await resolveBucket({ tenantId: "JGCgGm6SBcf40Y5oIKUg" })).toBe("internal");
  });
});

describe("cost estimation", () => {
  it("estimates input tokens from chars (~4 chars/token) incl. system", () => {
    expect(estimateInputTokens([{ content: "a".repeat(400) }], "b".repeat(400))).toBe(200);
  });
  it("rounds cost UP and reserves the worst-case model", () => {
    const deepseek = estimateCostCents({ inputTokens: 1000, outputTokens: 1000, model: "deepseek-chat" });
    const mini = estimateCostCents({ inputTokens: 1000, outputTokens: 1000, model: "gpt-4o-mini" });
    expect(deepseek).toBeGreaterThanOrEqual(mini);
    const reserve = estimateMaxReserveCents({ inputTokens: 1000, outputTokens: 1000, models: ["deepseek-chat", "gpt-4o-mini"] });
    expect(reserve).toBe(Math.max(deepseek, mini));
  });
  it("never reserves zero", () => {
    expect(estimateMaxReserveCents({ inputTokens: 1, outputTokens: 1, models: ["gpt-4o-mini"] })).toBeGreaterThanOrEqual(1);
  });
  it("token caps are enforced-configurable", () => {
    const caps = getTokenCaps();
    expect(caps.maxInputTokens).toBeGreaterThan(0);
    expect(caps.maxOutputTokens).toBeGreaterThan(0);
  });
});

describe("reserveAiBudget — atomic reserve", () => {
  it("allows a request under limit and increments tenant + global", async () => {
    const r = await reserveAiBudget({ tenantId: "t1", plan: "solo" }, 5);
    expect(r.ok).toBe(true);
    expect(store.get(tPath("t1"))).toMatchObject({ requests: 1, reservedCents: 5, bucket: "solo" });
    expect(store.get(GPATH)).toMatchObject({ reservedCents: 5 });
  });

  it("blocks on the REQUEST cap first (reached before $)", async () => {
    store.set(tPath("t1"), { requests: 50, reservedCents: 1 }); // solo cap = 50 req
    const r = await reserveAiBudget({ tenantId: "t1", plan: "solo" }, 1);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("tenant_requests");
    // nothing mutated
    expect(store.get(tPath("t1"))).toMatchObject({ requests: 50 });
  });

  it("blocks on the COST cap first (reached before requests)", async () => {
    store.set(tPath("t1"), { requests: 1, reservedCents: 99 }); // solo cap = 100 cents
    const r = await reserveAiBudget({ tenantId: "t1", plan: "solo" }, 5);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("tenant_cost");
  });

  it("blocks on the GLOBAL budget even when the tenant is under its own limit", async () => {
    store.set(GPATH, { reservedCents: 2499 }); // global cap 2500
    const r = await reserveAiBudget({ tenantId: "t2", plan: "scale" }, 5);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("global_budget");
  });

  it("serializes concurrent reserves so they cannot collectively exceed the cap", async () => {
    // solo cap 50 requests; fire 60 sequential (transaction mock is atomic)
    const ctx = { tenantId: "race", plan: "solo" };
    let allowed = 0;
    for (let i = 0; i < 60; i++) {
      const r = await reserveAiBudget(ctx, 1);
      if (r.ok) allowed++;
    }
    expect(allowed).toBe(50);
    expect(store.get(tPath("race")).requests).toBe(50);
  });

  it("fails CLOSED when the transaction errors", async () => {
    const spy = vi.spyOn(adminDb, "runTransaction").mockRejectedValueOnce(new Error("firestore down"));
    const r = await reserveAiBudget({ tenantId: "t1", plan: "solo" }, 5);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("error");
    spy.mockRestore();
  });
});

describe("reconcile / release", () => {
  it("reconcile replaces the reserved estimate with actual spend and records it", async () => {
    const r = await reserveAiBudget({ tenantId: "t3", plan: "pro" }, 20);
    expect(store.get(tPath("t3")).reservedCents).toBe(20);
    await reconcileAiBudget(r.reservation, 7); // actual cheaper than reserved
    expect(store.get(tPath("t3")).reservedCents).toBe(7);   // 20 + (7-20)
    expect(store.get(tPath("t3")).actualCents).toBe(7);
    expect(store.get(GPATH).reservedCents).toBe(7);
    expect(store.get(GPATH).actualCents).toBe(7);
    // request count is untouched by reconcile
    expect(store.get(tPath("t3")).requests).toBe(1);
  });

  it("release backs out the whole reservation (request + cents) on total failure", async () => {
    const r = await reserveAiBudget({ tenantId: "t4", plan: "studio" }, 12);
    expect(store.get(tPath("t4"))).toMatchObject({ requests: 1, reservedCents: 12 });
    await releaseAiBudget(r.reservation);
    expect(store.get(tPath("t4"))).toMatchObject({ requests: 0, reservedCents: 0 });
    expect(store.get(GPATH).reservedCents).toBe(0);
  });
});

describe("AiBudgetError", () => {
  it("carries a friendly user message and is detectable", () => {
    const e = new AiBudgetError();
    expect(isAiBudgetError(e)).toBe(true);
    expect(e.userMessage).toMatch(/limit/i);
    expect(isAiBudgetError(new Error("x"))).toBe(false);
  });
});
