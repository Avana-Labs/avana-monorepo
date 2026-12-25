// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { SystemModelMessage } from "ai"
import { ASK_AI_CONFIG } from "./config"

export function askAIRequestPolicy(
  env: Record<string, string | undefined> = process.env,
  modelTier: "fast" | "reasoning" = "reasoning",
) {
  const serviceTier = env.ASK_AI_SERVICE_TIER?.trim() || ASK_AI_CONFIG.openAIServiceTier
  if (serviceTier !== "default" && serviceTier !== "fast") throw Error("ASK_AI_SERVICE_TIER must be default or fast")
  const reasoningEffort = modelTier === "fast" ? ASK_AI_CONFIG.fastReasoningEffort : ASK_AI_CONFIG.reasoningEffort
  // OpenAI keeps no copy of a person's chat. The SDK then asks for each step's reasoning encrypted and hands it back
  // with the tool results, so a turn of several steps reads the same; earlier answers go as words (plainHistory.ts).
  return { serviceTier, reasoningEffort, textVerbosity: ASK_AI_CONFIG.textVerbosity, store: false }
}

/**
 * Prompt caching on the GPT-5.6 and later models (developers.openai.com/api/docs/guides/prompt-caching). No
 * `promptCacheKey`: OpenAI routes these to their cache by itself, and one key for everybody's traffic is far past the
 * 15 requests a minute a key is meant for on older models. A cached token costs 1.25× to write and 0.1× to read, so a
 * turn answered in one call writes only the shared prefix (askAIInstructions): its own data and time are never read
 * again. A turn of several calls also writes what its next call reads back.
 */
export function askAIPromptCache(turn: "one call" | "several calls") {
  return { promptCacheOptions: { mode: turn === "one call" ? ("explicit" as const) : ("implicit" as const) } }
}

/** Only the shared prefix receives a cache breakpoint; changing wallet data follows it. */
export function askAIInstructions(shared: string, dynamic?: string): SystemModelMessage[] {
  return [
    { role: "system", content: shared, providerOptions: { openai: { promptCacheBreakpoint: { mode: "explicit" } } } },
    ...(dynamic ? [{ role: "system" as const, content: dynamic }] : []),
  ]
}
