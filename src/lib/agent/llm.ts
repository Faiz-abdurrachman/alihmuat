import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import type { z } from "zod";

export const PRIMARY_LLM_MODEL = "gemini-3.5-flash-lite";
export const SECONDARY_GOOGLE_MODEL = "gemini-3.1-flash-lite";
export const FALLBACK_LLM_MODEL = "gpt-5-mini";

const USD_TO_IDR = 16_500;
const MODEL_RATES_USD_PER_1M: Record<string, { in: number; out: number }> = {
  [PRIMARY_LLM_MODEL]: { in: 0.3, out: 2.5 },
  [SECONDARY_GOOGLE_MODEL]: { in: 0.25, out: 1.5 },
  [FALLBACK_LLM_MODEL]: { in: 0.25, out: 2.0 },
};

export type LlmSource =
  | "gemini_3_5_flash_lite"
  | "gemini_3_1_flash_lite"
  | "gpt_5_mini"
  | "deterministic_synthesis_fallback";

export interface LlmExecutionResult<T> {
  data: T;
  source: LlmSource;
  modelName: string;
  failoverTriggered: boolean;
  failoverReason?: string;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostIdr: number;
}

export interface LlmTestHooks {
  simulatePrimaryError?: Error;
  simulateFallbackData?: unknown;
  forceOfflineFallback?: boolean;
}

export interface StructuredLlmRequest<T> {
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  fallbackBuilder: () => T;
  timeoutMs?: number;
  testHooks?: LlmTestHooks;
}

function estimateCostIdr(
  modelName: string,
  tokensIn: number,
  tokensOut: number
): number {
  const rate = MODEL_RATES_USD_PER_1M[modelName];
  if (!rate) return 0;
  const usd = (tokensIn / 1_000_000) * rate.in + (tokensOut / 1_000_000) * rate.out;
  return Number((usd * USD_TO_IDR).toFixed(2));
}

async function callModelStructured<T>(
  provider: "google" | "openai",
  modelName: string,
  schema: z.ZodType<T>,
  system: string,
  prompt: string,
  timeoutMs: number,
  maxRetries = 1
): Promise<{ data: T; tokensIn: number; tokensOut: number }> {
  const model =
    provider === "google" ? google(modelName) : openai(modelName);

  const result = await generateText({
    model,
    system,
    prompt,
    output: Output.object({ schema }),
    maxRetries,
    abortSignal: AbortSignal.timeout(timeoutMs),
    ...(provider === "google"
      ? {
          providerOptions: {
            google: {
              thinkingConfig: {
                thinkingLevel: "minimal",
              },
            },
          },
        }
      : {}),
  });

  const parsed = schema.parse(result.output);
  const tokensIn = result.usage?.inputTokens ?? 0;
  const tokensOut = result.usage?.outputTokens ?? 0;

  return { data: parsed, tokensIn, tokensOut };
}

/**
 * Circuit-breaker structured LLM invoker:
 * 1. Primary: Gemini 3.5 Flash Lite (thinkingLevel=minimal, 1 fast retry inside timeout)
 * 2. Cross-Provider Failover: GPT-5 Mini (when OPENAI_API_KEY is configured)
 * 3. Intra-Google Failover: Gemini 3.1 Flash Lite (guards against transient per-model 503 bursts)
 * 4. Deterministic Synthesis Fallback: strictly schema-validated & transparently tagged
 */
export async function runStructuredLlm<T>(
  req: StructuredLlmRequest<T>
): Promise<LlmExecutionResult<T>> {
  const start = Date.now();
  const timeoutMs = req.timeoutMs ?? 8000;
  const hasGoogleKey = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());

  if (req.testHooks?.forceOfflineFallback) {
    return {
      data: req.schema.parse(req.fallbackBuilder()),
      source: "deterministic_synthesis_fallback",
      modelName: "deterministic-fallback",
      failoverTriggered: false,
      latencyMs: Date.now() - start,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostIdr: 0,
    };
  }

  let primaryErrorMsg: string | undefined;

  // Attempt 1: Primary Gemini 3.5 Flash Lite
  if (hasGoogleKey || req.testHooks?.simulatePrimaryError) {
    try {
      if (req.testHooks?.simulatePrimaryError) {
        throw req.testHooks.simulatePrimaryError;
      }
      const res = await callModelStructured(
        "google",
        PRIMARY_LLM_MODEL,
        req.schema,
        req.system,
        req.prompt,
        timeoutMs,
        1
      );
      return {
        data: res.data,
        source: "gemini_3_5_flash_lite",
        modelName: PRIMARY_LLM_MODEL,
        failoverTriggered: false,
        latencyMs: Date.now() - start,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        estimatedCostIdr: estimateCostIdr(
          PRIMARY_LLM_MODEL,
          res.tokensIn,
          res.tokensOut
        ),
      };
    } catch (err) {
      primaryErrorMsg =
        err instanceof Error ? err.message : "Primary LLM failed";
    }
  }

  // Attempt 2: Cross-Provider Circuit-Breaker Failover to GPT-5 Mini
  if (hasOpenAiKey || req.testHooks?.simulateFallbackData !== undefined) {
    try {
      if (req.testHooks?.simulateFallbackData !== undefined) {
        const parsed = req.schema.parse(req.testHooks.simulateFallbackData);
        return {
          data: parsed,
          source: "gpt_5_mini",
          modelName: FALLBACK_LLM_MODEL,
          failoverTriggered: true,
          failoverReason: primaryErrorMsg ?? "Primary provider unavailable",
          latencyMs: Date.now() - start,
          tokensIn: 420,
          tokensOut: 190,
          estimatedCostIdr: estimateCostIdr(FALLBACK_LLM_MODEL, 420, 190),
        };
      }
      const res = await callModelStructured(
        "openai",
        FALLBACK_LLM_MODEL,
        req.schema,
        req.system,
        req.prompt,
        timeoutMs,
        0
      );
      return {
        data: res.data,
        source: "gpt_5_mini",
        modelName: FALLBACK_LLM_MODEL,
        failoverTriggered: Boolean(primaryErrorMsg),
        failoverReason: primaryErrorMsg,
        latencyMs: Date.now() - start,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        estimatedCostIdr: estimateCostIdr(
          FALLBACK_LLM_MODEL,
          res.tokensIn,
          res.tokensOut
        ),
      };
    } catch (fallbackErr) {
      const fbMsg =
        fallbackErr instanceof Error ? fallbackErr.message : "Fallback LLM failed";
      primaryErrorMsg = primaryErrorMsg
        ? `${primaryErrorMsg}; failover: ${fbMsg}`
        : fbMsg;
    }
  }

  // Attempt 3: Intra-Google Failover to Gemini 3.1 Flash Lite on transient per-model 503 spikes
  if (hasGoogleKey && !req.testHooks?.simulatePrimaryError) {
    try {
      const res = await callModelStructured(
        "google",
        SECONDARY_GOOGLE_MODEL,
        req.schema,
        req.system,
        req.prompt,
        Math.min(timeoutMs, 6500),
        0
      );
      return {
        data: res.data,
        source: "gemini_3_1_flash_lite",
        modelName: SECONDARY_GOOGLE_MODEL,
        failoverTriggered: true,
        failoverReason: primaryErrorMsg ?? "Primary Gemini model unavailable",
        latencyMs: Date.now() - start,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        estimatedCostIdr: estimateCostIdr(
          SECONDARY_GOOGLE_MODEL,
          res.tokensIn,
          res.tokensOut
        ),
      };
    } catch (secondaryErr) {
      const secMsg =
        secondaryErr instanceof Error
          ? secondaryErr.message
          : "Secondary Gemini failed";
      primaryErrorMsg = primaryErrorMsg
        ? `${primaryErrorMsg}; gemini-3.1: ${secMsg}`
        : secMsg;
    }
  }

  // Attempt 4: Deterministic Offline Synthesis Fallback (transparently labeled)
  return {
    data: req.schema.parse(req.fallbackBuilder()),
    source: "deterministic_synthesis_fallback",
    modelName: "deterministic-fallback",
    failoverTriggered: Boolean(primaryErrorMsg),
    failoverReason: primaryErrorMsg ?? "No live LLM API keys configured",
    latencyMs: Date.now() - start,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostIdr: 0,
  };
}
