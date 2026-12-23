import { trackPlatformUsage as trackUsage } from "@/lib/usageTracking";
import {
  reserveAiBudget,
  reconcileAiBudget,
  releaseAiBudget,
  estimateInputTokens,
  estimateMaxReserveCents,
  estimateCostCents,
  getTokenCaps,
  AiBudgetError,
} from "@/lib/aiBudget";

/**
 * Centralized AI provider abstraction.
 *
 * Provider priority:
 *   1. DeepSeek (deepseek-chat) — primary, cheap
 *   2. OpenAI (gpt-4o-mini)     — runtime fallback if DeepSeek fails or is unconfigured
 *
 * Logs to console whenever the fallback activates so Vercel logs surface it.
 */

const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY;
const OPENAI_KEY   = process.env.OPENAI_API_KEY;

const PROVIDERS = {
  deepseek: {
    url:   "https://api.deepseek.com/v1/chat/completions",
    model: "deepseek-chat",
    key:   DEEPSEEK_KEY,
  },
  openai: {
    url:   "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    key:   OPENAI_KEY,
  },
};

export function aiAvailable() {
  return !!(DEEPSEEK_KEY || OPENAI_KEY);
}

export function activeProvider() {
  return DEEPSEEK_KEY ? "deepseek" : OPENAI_KEY ? "openai" : null;
}

/**
 * Call the AI with automatic fallback.
 *
 * @param {Object[]} messages   - Array of {role, content} message objects
 * @param {Object}   options    - max_tokens, temperature, system (optional system prompt string)
 * @param {string}   callerTag  - Short label for logging (e.g. "ai-chat", "social-captions")
 * @param {Object}   ctx        - Budget context { tenantId, plan?, bucket? }. Drives
 *                                 the per-tenant monthly request/$ caps + the global
 *                                 budget. Enforced inside callAI so the fallback and
 *                                 any retries are counted as ONE logical request.
 * @returns {Promise<string>}   - The assistant's reply text
 * @throws {AiBudgetError}       - If a usage/spend limit is reached (optional AI should
 *                                 surface err.userMessage and never 500 core flow)
 * @throws                       - If all providers fail or none are configured
 */
export async function callAI(messages, options = {}, callerTag = "ai", ctx = null) {
  const { temperature = 0.7, system } = options;

  if (!aiAvailable()) {
    throw new Error("No AI provider configured — set DEEPSEEK_API_KEY or OPENAI_API_KEY");
  }

  // ── Token caps ────────────────────────────────────────────────────────────
  const caps = getTokenCaps();
  const inputTokens = estimateInputTokens(messages, system);
  if (inputTokens > caps.maxInputTokens) {
    throw new AiBudgetError(
      "That request is too long for the AI to process. Please shorten it and try again.",
      { reason: "input_too_large" }
    );
  }
  // Clamp requested output to the hard ceiling.
  const max_tokens = Math.min(Number(options.max_tokens) || 512, caps.maxOutputTokens);

  const builtMessages = system
    ? [{ role: "system", content: system }, ...messages]
    : messages;

  // Ordered list of providers to try
  const order = DEEPSEEK_KEY
    ? [PROVIDERS.deepseek, PROVIDERS.openai].filter((p) => p.key)
    : [PROVIDERS.openai].filter((p) => p.key);

  // ── Atomic reserve BEFORE the call (worst-case across candidate models) ─────
  const reserveCents = estimateMaxReserveCents({
    inputTokens,
    outputTokens: max_tokens,
    models: order.map((p) => p.model),
  });
  const { ok, reservation } = await reserveAiBudget(ctx || {}, reserveCents);
  if (!ok) {
    throw new AiBudgetError(undefined, { reason: "limit_reached" });
  }

  let lastError;

  try {
    for (let i = 0; i < order.length; i++) {
      const provider = order[i];
      const isFallback = i > 0;

      if (isFallback) {
        console.warn(
          `[ai/${callerTag}] DeepSeek failed — falling back to OpenAI (${provider.model}). Previous error: ${lastError?.message}`
        );
      }

      try {
        const res = await fetch(provider.url, {
          method:  "POST",
          headers: {
            "Content-Type":  "application/json",
            "Authorization": `Bearer ${provider.key}`,
          },
          body: JSON.stringify({
            model:       provider.model,
            max_tokens,
            temperature,
            messages:    builtMessages,
          }),
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`${provider.model} HTTP ${res.status}: ${errText.slice(0, 200)}`);
        }

        const data = await res.json();
        const content = data.choices?.[0]?.message?.content;
        if (!content) throw new Error(`${provider.model} returned empty content`);

        if (isFallback) {
          console.warn(`[ai/${callerTag}] OpenAI fallback succeeded`);
          trackUsage("aiFallbackCalls");
        }

        // Actual usage — prefer provider-reported token counts; else estimate.
        const usage = data.usage || {};
        const actualIn  = Number(usage.prompt_tokens)     || inputTokens;
        const actualOut = Number(usage.completion_tokens) || Math.ceil(content.length / 4);
        const actualCents = estimateCostCents({
          inputTokens: actualIn,
          outputTokens: actualOut,
          model: provider.model,
        });

        // Reconcile the reservation to the real cost (releases the difference).
        await reconcileAiBudget(reservation, actualCents);

        trackUsage("aiCalls");
        trackUsage("aiTokensEst", actualIn + actualOut);

        return content.trim();
      } catch (err) {
        lastError = err;
        console.error(`[ai/${callerTag}] Provider ${provider.model} failed:`, err.message);
      }
    }

    // All providers failed — the request did not consume provider spend, so
    // release the whole reservation (request + reserved cents).
    await releaseAiBudget(reservation);
    throw lastError || new Error("All AI providers failed");
  } catch (err) {
    // Any unexpected throw after reserving (that isn't the handled all-failed
    // path above, which already released): release so we don't leak a hold.
    if (reservation && err !== lastError && !(err instanceof AiBudgetError)) {
      await releaseAiBudget(reservation);
    }
    throw err;
  }
}
