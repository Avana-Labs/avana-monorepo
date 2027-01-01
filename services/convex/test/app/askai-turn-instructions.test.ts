// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What one turn is sent: the instruction sections it can use, and the model tier it runs on.
import { describe, expect, it } from "vitest"
import { ASK_AI_AGENT_INSTRUCTIONS, askAIAgentInstructions } from "../../convex/lib/askAI/agentInstructions"
import { applyAskAITurnPreferences, routeAskAITurn } from "../../convex/lib/askAI/domainGate"

const EVERY = { tools: true, aave: true, actions: true, stress: true }
const PUBLIC = { tools: false, aave: false, actions: false, stress: false }

describe("the instructions a turn is sent", () => {
  it("are the full text when the turn can use every section", () => {
    expect(askAIAgentInstructions(EVERY)).toBe(ASK_AI_AGENT_INSTRUCTIONS)
  })

  it("leave out the rules on tools, Aave and cards for a market question answered from data read ahead", () => {
    const sent = askAIAgentInstructions(PUBLIC)
    expect(sent.length).toBeLessThan(ASK_AI_AGENT_INSTRUCTIONS.length * 0.65)
    expect(sent).not.toContain("Tool economy")
    expect(sent).not.toContain("Aave grounding")
    expect(sent).not.toContain("call propose_action or propose_swap")
    expect(sent).not.toContain("create_checkin")
    // The voice, the figures' format, the answer blocks and what Avana does not do stay on every turn.
    for (const rule of [
      "Never call it Loop",
      "Write every dollar amount like $962,728.13",
      "Never invent a balance",
      "The safest or lowest-risk LP",
      "Liquidation: answer how it works",
      "```options",
      "What Avana does not do",
      "Markets on this network",
    ])
      expect(sent).toContain(rule)
  })

  it("keep each section whole and in order, whatever is left out", () => {
    const sent = askAIAgentInstructions({ tools: true, aave: false, actions: true, stress: false })
    expect(sent).toContain("Tool economy")
    expect(sent).toContain("call propose_action or propose_swap")
    // A card's rules bring the stress test's: a card answer can be asked "what if" next.
    expect(sent).toContain("Stress tests:")
    expect(sent.indexOf("Tool economy")).toBeLessThan(sent.indexOf("Honesty & grounding"))
    expect(sent.indexOf("\nRisk & actions\n")).toBeLessThan(sent.indexOf("\nAnswer blocks\n"))
  })
})

describe("the model tier a turn runs on", () => {
  const tier = (prompt: string) => applyAskAITurnPreferences(routeAskAITurn(prompt), { model: "auto", aaveData: true }).modelTier

  it.each(["What is my health factor?", "What's my health factor", "Show my health factor"])("reads a plain health factor on the fast tier: %s", (prompt) => {
    expect(routeAskAITurn(prompt).tools).toEqual(["read_position_risk"])
    expect(tier(prompt)).toBe("fast")
  })

  it.each(["Is my health factor safe?", "Why is my health factor so low?", "What is my health factor if ETH falls 20%?", "How close am I to liquidation?"])(
    "keeps the longer thinking for a question that weighs it: %s",
    (prompt) => {
      expect(tier(prompt)).toBe("reasoning")
    },
  )
})
