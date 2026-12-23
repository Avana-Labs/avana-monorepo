// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { ModelMessage } from "ai"
import { describe, expect, it } from "vitest"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"
import { estimateMessageTokens, fitAskAIContext } from "../../convex/lib/askAI/contextBudget"

const text = (role: "user" | "assistant", tokens: number, tag = ""): ModelMessage =>
  ({ role, content: `${tag}${"x".repeat(tokens * 4 - tag.length)}` }) as ModelMessage
const none = { search: [], recent: [], inputMessages: [], inputPrompt: [], existingResponses: [] }

describe("Ask AI context: 50,000 tokens a turn (Josue, 23 Dec)", () => {
  it("the meter and the budget are both 50,000", () => {
    expect(ASK_AI_CONFIG.contextWindowTokens).toBe(50_000)
  })

  it("keeps everything when it fits, in the library's order", () => {
    const search = [text("user", 10, "s")]
    const recent = [text("user", 10, "r1"), text("assistant", 10, "r2")]
    const prompt = [text("user", 10, "q")]
    expect(fitAskAIContext({ ...none, search, recent, inputPrompt: prompt }, 1_000)).toEqual([...search, ...recent, ...prompt])
  })

  it("drops the oldest history first and never the question", () => {
    const recent = [text("user", 400, "old"), text("assistant", 400, "mid"), text("user", 400, "new")]
    const prompt = [text("user", 300, "q")]
    const kept = fitAskAIContext({ ...none, recent, inputPrompt: prompt }, 1_200)
    expect(kept.map((m) => String(m.content).slice(0, 3))).toEqual(["mid", "new", "q" + "x".repeat(2)])
  })

  it("other chats' matches go before this chat's messages", () => {
    const search = [text("user", 300, "s")]
    const recent = [text("user", 300, "r")]
    const kept = fitAskAIContext({ ...none, search, recent, inputPrompt: [text("user", 100, "q")] }, 450)
    expect(kept.some((m) => String(m.content).startsWith("s"))).toBe(false)
    expect(kept.some((m) => String(m.content).startsWith("r"))).toBe(true)
  })

  it("a question larger than the budget still goes in whole, with no history", () => {
    const prompt = [text("user", 60_000, "q")]
    expect(fitAskAIContext({ ...none, recent: [text("user", 10)], inputPrompt: prompt })).toEqual(prompt)
  })

  it("counts an image as a flat share", () => {
    const message = { role: "user", content: [{ type: "text", text: "x".repeat(40) }, { type: "image", image: "data" }] }
    expect(estimateMessageTokens(message as ModelMessage)).toBe(10 + 1_000)
  })

  it("the instructions fit inside the reserved share", () => {
    expect(Math.ceil(ASK_AI_AGENT_INSTRUCTIONS.length / 4)).toBeLessThan(10_000)
  })
})
