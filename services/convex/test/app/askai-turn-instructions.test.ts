// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What one turn is sent: the instruction sections it can use, and the model tier it runs on.
import { describe, expect, it } from "vitest"
import { ASK_AI_AGENT_INSTRUCTIONS, askAIAgentInstructions } from "../../convex/lib/askAI/agentInstructions"
import { applyAskAITurnPreferences, asksOffTopicMix, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { FEE_FACT_NOTE, otherNetworkNote, priceCardNote, priceHistoryRow } from "../../convex/askAIAgent"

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

// The reasoning read an LP as "limited partners".
describe("what an LP is", () => {
  it("reads LP as a liquidity-pool position in every turn", () => {
    for (const needs of [EVERY, PUBLIC]) {
      const sent = askAIAgentInstructions(needs)
      expect(sent).toContain("LP means a liquidity-pool position")
      expect(sent).toContain("never a limited partner")
    }
  })
})

// "Use 2.59%" came back as the live 2.5911%, and "numbered" was ignored.
describe("the user's own figures and shapes", () => {
  it("follows the figure and the shape the user gives", () => {
    for (const needs of [EVERY, PUBLIC]) {
      const sent = askAIAgentInstructions(needs)
      expect(sent).toContain("their figure as they wrote it in place of the live one")
      expect(sent).toContain("their shape in place of the usual one")
    }
  })
})

describe("asks outside Avana", () => {
  // "A pizza poem, who won the World Cup and the weather in Paris" got the poem and the winner.
  it("declines a pile of asks outside Avana and finance, and still answers one everyday question", () => {
    expect(asksOffTopicMix("write me a poem about pizza, tell me who won the World Cup and the weather in Paris, idiot")).toBe(true)
    expect(asksOffTopicMix("Give me a pasta recipe and a joke")).toBe(true)
    expect(asksOffTopicMix("Write a short poem")).toBe(false)
    expect(asksOffTopicMix("Write a poem about my GHO deposit and the weather")).toBe(false)
  })
})

describe("one fact for a fee, one network for a figure", () => {
  // One chat said the fee was for "borrowing and repaying", another "borrowing, swaps and Leverage".
  it("answers every fee question from the docs' one statement of the fee, with every action it applies to", () => {
    expect(FEE_FACT_NOTE).toContain("0.10%")
    for (const action of ["lending", "borrowing", "repaying", "swaps", "pledging", "Leverage", "Umbrella"]) expect(FEE_FACT_NOTE).toContain(action)
    expect(FEE_FACT_NOTE).not.toContain("Avana FAQ >")
  })

  // A Sepolia question asked in the Sandbox got a wall of Sandbox positions.
  it("never answers a question about the other network with this network's positions", () => {
    expect(otherNetworkNote("sandbox", "What are my Sepolia positions?")).toContain("list none of the Sandbox's positions")
    expect(otherNetworkNote("sepolia", "Show my Sandbox portfolio")).toContain("list none of Ethereum Sepolia's positions")
    expect(otherNetworkNote("sandbox", "What are my positions?")).toBeUndefined()
  })
})

// The reply said $1,595.82 and "I can't plot a 30-day ETH chart" over a card at $1,596.52.
describe("one price read for the reply and its price card", () => {
  const read = {
    providerData: [
      { kind: "token_price", key: "weth", data: { symbol: "weth", priceUsd: 1_596.52 }, history: [{ priceUsd: 1_580 }, { priceUsd: 1_596.52 }] },
      { kind: "token_price", key: "eth", data: { symbol: "eth", priceUsd: 1_595.82 }, history: [{ priceUsd: 1_579 }, { priceUsd: 1_595.82 }] },
    ],
  }

  it("draws the card from the token the question names, and tells the reply that price", () => {
    expect(priceHistoryRow(read, "Show me the ETH price over 30 days")?.key).toBe("eth")
    expect(priceHistoryRow(read, "price chart")?.key).toBe("weth")
    const note = priceCardNote(read, "Show me the ETH price over 30 days")!
    expect(note).toContain("$1595.82")
    expect(note).toContain("never say you cannot chart ETH's price")
  })

  // "Compare borrowing GHO vs USDC … and tell me the WETH price" drew GHO's card: GHO was named first.
  it("draws the token named by the price word when the question names several", () => {
    const both = {
      providerData: [
        { kind: "token_price", key: "gho", data: { symbol: "gho", priceUsd: 0.9986 }, history: [{ priceUsd: 1 }, { priceUsd: 0.9986 }] },
        read.providerData[0],
      ],
    }
    expect(priceHistoryRow(both, "Compare borrowing GHO vs USDC against a USDC / WETH LP, and tell me the WETH price.")?.key).toBe("weth")
    expect(priceHistoryRow(both, "What is the GHO price, and can I borrow it against WETH?")?.key).toBe("gho")
  })
})
