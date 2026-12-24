// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { expect, it } from "vitest"
import { askAIInstructions, askAIPromptCache, askAIRequestPolicy } from "../../convex/lib/askAI/requestPolicy"
it("uses standard service unless explicitly configured otherwise", () => {
  expect(askAIRequestPolicy({}).serviceTier).toBe("default")
  expect(askAIRequestPolicy({ ASK_AI_SERVICE_TIER: "fast" }).serviceTier).toBe("fast")
  expect(() => askAIRequestPolicy({ ASK_AI_SERVICE_TIER: "typo" })).toThrow()
})
it("asks OpenAI to keep no copy of the chat", () => {
  expect(askAIRequestPolicy({}).store).toBe(false)
})
it("thinks briefly on the fast tier so its first words arrive sooner", () => {
  expect(askAIRequestPolicy({}).reasoningEffort).toBe("medium")
  expect(askAIRequestPolicy({}, "reasoning").reasoningEffort).toBe("medium")
  expect(askAIRequestPolicy({}, "fast").reasoningEffort).toBe("low")
})
it("caches the shared prefix alone for a one-call turn, and the turn's own steps when it makes several", () => {
  expect(askAIPromptCache("one call")).toEqual({ promptCacheOptions: { mode: "explicit" } })
  expect(askAIPromptCache("several calls")).toEqual({ promptCacheOptions: { mode: "implicit" } })
  // One key for everybody's traffic is past what a key is for; the GPT-5.6+ models route without one.
  expect(askAIPromptCache("one call")).not.toHaveProperty("promptCacheKey")
})
it("keeps wallet data outside the shared cache prefix", () => {
  const first = askAIInstructions("Shared policy", "wallet A")
  const second = askAIInstructions("Shared policy", "wallet B")
  expect(first[0]).toEqual(second[0])
  expect(first[1]!.providerOptions).toBeUndefined()
  expect(first[1]!.content).toBe("wallet A")
  expect(second[1]!.content).toBe("wallet B")
})
