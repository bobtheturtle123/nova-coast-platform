import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

// Control the budget layer so we can assert callAI enforces it (reserve →
// call → reconcile / release) around the provider loop.
class AiBudgetError extends Error {
  constructor(message, { reason } = {}) {
    super(message || "AI limit reached");
    this.name = "AiBudgetError";
    this.code = "AI_BUDGET";
    this.reason = reason || "limit_reached";
    this.userMessage = "AI limit reached";
  }
}

const budget = {
  reserveAiBudget: vi.fn(async () => ({ ok: true, reservation: { id: "res" } })),
  reconcileAiBudget: vi.fn(async () => {}),
  releaseAiBudget: vi.fn(async () => {}),
  estimateInputTokens: vi.fn(() => 100),
  estimateMaxReserveCents: vi.fn(() => 10),
  estimateCostCents: vi.fn(() => 3),
  getTokenCaps: vi.fn(() => ({ maxInputTokens: 8000, maxOutputTokens: 2000 })),
};

vi.mock("@/lib/aiBudget", () => ({ ...budget, AiBudgetError }));
vi.mock("@/lib/usageTracking", () => ({ trackPlatformUsage: vi.fn() }));

let callAI;
beforeAll(async () => {
  process.env.DEEPSEEK_API_KEY = "ds-test";
  delete process.env.OPENAI_API_KEY; // single provider keeps assertions simple
  ({ callAI } = await import("@/lib/ai"));
});

function okResponse(content, usage) {
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content } }], usage }),
  };
}

beforeEach(() => {
  for (const fn of Object.values(budget)) fn.mockClear();
  budget.reserveAiBudget.mockResolvedValue({ ok: true, reservation: { id: "res" } });
  budget.getTokenCaps.mockReturnValue({ maxInputTokens: 8000, maxOutputTokens: 2000 });
  budget.estimateInputTokens.mockReturnValue(100);
  global.fetch = vi.fn();
});

describe("callAI budget enforcement", () => {
  it("blocks with AiBudgetError and never calls the provider when reserve fails", async () => {
    budget.reserveAiBudget.mockResolvedValue({ ok: false, reason: "limit_reached" });
    await expect(callAI([{ role: "user", content: "hi" }], {}, "test", { tenantId: "t1" }))
      .rejects.toBeInstanceOf(AiBudgetError);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(budget.reconcileAiBudget).not.toHaveBeenCalled();
  });

  it("rejects an over-long prompt before reserving", async () => {
    budget.getTokenCaps.mockReturnValue({ maxInputTokens: 50, maxOutputTokens: 2000 });
    budget.estimateInputTokens.mockReturnValue(51);
    await expect(callAI([{ role: "user", content: "x" }], {}, "test", { tenantId: "t1" }))
      .rejects.toMatchObject({ code: "AI_BUDGET", reason: "input_too_large" });
    expect(budget.reserveAiBudget).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("clamps requested output tokens to the configured ceiling", async () => {
    global.fetch.mockResolvedValue(okResponse("hello", { prompt_tokens: 10, completion_tokens: 5 }));
    await callAI([{ role: "user", content: "hi" }], { max_tokens: 99999 }, "test", { tenantId: "t1" });
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(2000);
  });

  it("reconciles to provider-reported usage on success", async () => {
    global.fetch.mockResolvedValue(okResponse("  hi there  ", { prompt_tokens: 120, completion_tokens: 40 }));
    const out = await callAI([{ role: "user", content: "hi" }], {}, "test", { tenantId: "t1" });
    expect(out).toBe("hi there"); // trimmed
    expect(budget.estimateCostCents).toHaveBeenCalledWith(
      expect.objectContaining({ inputTokens: 120, outputTokens: 40 })
    );
    expect(budget.reconcileAiBudget).toHaveBeenCalledWith({ id: "res" }, 3);
    expect(budget.releaseAiBudget).not.toHaveBeenCalled();
  });

  it("releases the whole reservation when the provider fails", async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 500, text: async () => "boom" });
    await expect(callAI([{ role: "user", content: "hi" }], {}, "test", { tenantId: "t1" }))
      .rejects.toThrow();
    expect(budget.releaseAiBudget).toHaveBeenCalledWith({ id: "res" });
    expect(budget.reconcileAiBudget).not.toHaveBeenCalled();
  });
});
