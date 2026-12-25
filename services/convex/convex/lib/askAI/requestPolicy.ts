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
  return { serviceTier, reasoningEffort, textVerbosity: ASK_AI_CONFIG.textVerbosity, store: false }
}

/** No `promptCacheKey`: OpenAI routes these to their cache by itself, and one key for everybody's traffic is far past the 15 requests a minute a key is meant for on older models. */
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
