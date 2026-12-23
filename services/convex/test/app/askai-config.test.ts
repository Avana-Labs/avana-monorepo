// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { afterEach, describe, expect, it } from "vitest"
import { getAskAIServerConfig } from "../../convex/lib/askAI/serverConfig"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"

const originalEnv = { ...process.env }

afterEach(() => {
  process.env = { ...originalEnv }
})

describe("Ask AI server configuration", () => {
  it("budgets each turn at 50,000 tokens, the figure the meter shows (Josue, 23 Dec)", () => {
    expect(ASK_AI_CONFIG.contextWindowTokens).toBe(50_000)
  })

  it("defaults to the production model", () => {
    delete process.env.ASK_AI_MODEL

    expect(getAskAIServerConfig()).toMatchObject({
      model: "gpt-6-luna",
      providers: {
        openAIConfigured: false,
      },
    })
  })

  it("accepts explicit model and output limits", () => {
    process.env.ASK_AI_MODEL = "test-model"
    process.env.ASK_AI_MAX_OUTPUT_TOKENS = "750"

    expect(getAskAIServerConfig()).toMatchObject({
      model: "test-model",
      maxOutputTokens: 750,
    })
  })

  it("rejects invalid configuration", () => {
    process.env.ASK_AI_MAX_OUTPUT_TOKENS = "0"
    expect(() => getAskAIServerConfig()).toThrow("Expected a positive integer")
  })
})
