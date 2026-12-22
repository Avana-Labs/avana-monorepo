// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Non-secret Ask AI policy shared by the Convex orchestration and UI.
 * Keep limits here so model, token, and request policy cannot drift between surfaces.
 */
export const ASK_AI_CONFIG = {
  agentName: "avana-ask-ai",
  defaultModel: "gpt-6-luna",
  fastModel: "gpt-6-luna",
  openAIServiceTier: "default",
  contextWindowTokens: 1_050_000,
  maxInputCharacters: 2_000,
  // Counts the reasoning tokens too (medium effort): 900 cut long answers mid-sentence ("which range from 2.").
  maxOutputTokens: 2_400,
  // No topP: both tiers are reasoning models, and @ai-sdk/openai's responses
  // model sets `top_p: undefined` for a reasoning model whose effort is not
  // "none" (openai-responses-language-model.ts), so it never reached OpenAI —
  // it only produced an "unsupported feature" warning on every turn.
  reasoningEffort: "medium",
  // The fast tier (greetings, prices, pools, how Avana works) thinks briefly: medium effort held every answer back
  // several seconds before its first word, then the whole reply landed at once.
  fastReasoningEffort: "low",
  textVerbosity: "medium",
  maxToolSteps: 5,
  recentMessageLimit: 8,
  ragResultLimit: 6,
  // How often streamed words are written for the client to show; lower reads as live typing.
  streamThrottleMs: 150,
  limits: {
    messagesPerDay: 50,
    minimumMessageIntervalMs: 5_000,
    // Cost backstop, sized so `messagesPerDay` is the limit users actually hit: a RAG + tool turn
    // can spend several thousand tokens, so it covers every message at the per-turn reservation
    // (50 × 25k; a smaller budget blocked usage first and surfaced as a confusing "limit reached" error).
    dailyTokenBudget: 1_250_000,
    reservedTokensPerTurn: 25_000,
    globalReservedTokensPerDay: 100_000_000,
    globalMessagesPerDay: 20_000,
  },
  freshness: {
    tokenPriceStaleAfterMs: 20 * 60 * 1_000,
    // Past the ingest cadence (crons.ts: DefiLlama hourly, Aave every 30 minutes) plus a run's own time: at 30 and
    // 20 minutes the cached pools and Aave rates read as stale for part of every cycle and Ask AI had no rates.
    poolMetricsStaleAfterMs: 90 * 60 * 1_000,
    aaveMarketStaleAfterMs: 45 * 60 * 1_000,
  },
} as const

/** Images a question may carry (askAI.generateImageUploadUrl / enqueueTurn). */
export const ASK_AI_IMAGE_LIMITS = {
  contentTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  /** The question saved for an image sent without words. */
  defaultPrompt: "What can you tell me about this image?",
} as const

export const ASK_AI_WALLET_REQUIRED =
  "Connect your wallet to analyze your personal Avana positions. I can still answer general Avana and market questions without it."

/**
 * Feature flag for the deterministic mode-run cards (Risk / Stress / Returns) rendered
 * inline in Ask AI. OFF by default: when the env var is unset the entire mode-run path
 * is inert (no run is triggered, persisted, or rendered) and the existing Ask AI chat
 * is unchanged. Set NEXT_PUBLIC_ASK_AI_MODE_RUNS=1 to enable. Read at runtime (not baked
 * into ASK_AI_CONFIG) so both the Convex server and the client see the same value.
 */
export function askAiModeRunsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ASK_AI_MODE_RUNS === "1"
}
