// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// How Avana works, asked about one's own things, is answered from the docs; a token's recent move from its price.

import { describe, expect, test } from "vitest"
import { searchAvanaCorpus } from "../../convex/askAIRag"
import { ASK_AI_AGENT_INSTRUCTIONS, AVANA_FLOWS_NOTE, TEACHING_NOTE, asksTeaching, teachingNotes } from "../../convex/lib/askAI/agentInstructions"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { asksRecentMove, priceChartArgsFromPrompt } from "../../convex/lib/askAI/priceChart"

describe("how it works", () => {
  test.each([
    ["What happens to my LP when I pledge it?", "What happens to my LP position when I pledge it"],
    ["Who holds my LP when I pledge it?", "What happens to my LP position when I pledge it"],
    ["Can I lose my LP?", "Can I lose my LP"],
    ["What could make me lose my LP?", "Can I lose my LP"],
    ["Do I have to repay by a date?", "Does a loan have a due date"],
    ["Where does the yield come from?", "Where does the yield come from"],
    ["Do I keep earning fees when my LP is pledged?", "Do I keep the swap fees"],
    ["What happens if I get liquidated?", "What happens in a liquidation"],
  ])("reads the docs, and they answer it: %s", (question, heading) => {
    expect(routeAskAITurn(question).tools).toEqual(["search_avana_knowledge"])
    expect(searchAvanaCorpus(question).entries.slice(0, 3).some((entry) => entry.text.includes(heading))).toBe(true)
  })

  test.each([
    ["How much can I borrow if I pledge my LP?", "read_borrow_capacity"],
    ["Which LPs can I pledge?", "read_portfolio"],
    ["What is my health factor?", "read_position_risk"],
    ["What happens if ETH falls 20%?", "read_position_risk"],
  ])("a figure keeps its own read: %s", (question, tool) => {
    expect(routeAskAITurn(question).tools).toContain(tool)
  })
})

describe("a token's recent move", () => {
  test.each(["How did ETH move in the last 24 hours?", "Is BTC up today?", "ETH 24h change", "How is SOL doing today?"])("reads its price over a day: %s", (question) => {
    expect(routeAskAITurn(question).tools).toEqual(["price_chart"])
    expect(priceChartArgsFromPrompt(question)?.range).toBe("1D")
  })

  test("beside a rate, both are read", () => {
    const question = "What is the borrow rate for GHO, and how did ETH move in the last 24 hours?"
    expect(routeAskAITurn(question).tools).toEqual(["search_markets"])
    expect(asksRecentMove(question)).toBe(true)
  })

  test.each(["How did my ETH deposit move today?", "What is the ETH deposit rate today?"])("not the asker's own, nor a rate: %s", (question) => {
    expect(asksRecentMove(question)).toBe(false)
  })
})

// "Explain step by step how looping an LP position works on Avana" was answered with "I don't have the exact transaction sequence".
describe("Avana's own flows, explained from its docs", () => {
  test.each([
    "Explain step by step how looping an LP position works on Avana, with the risks at each step",
    "How does looping work?",
    "¿Cómo funciona el apalancamiento en Avana?",
  ])("the Leverage passage comes first or second: %s", (question) => {
    const found = searchAvanaCorpus(question).entries.slice(0, 2).map((entry) => entry.text)
    expect(found.some((text) => text.includes("How does Leverage work?"))).toBe(true)
  })

  test("the docs route keeps the looping question", () => {
    expect(routeAskAITurn("Explain step by step how looping an LP position works on Avana, with the risks at each step").tools).toEqual(["search_avana_knowledge"])
  })

  test("the answer walks the flow and works figures out, never hedging about Avana's own steps", () => {
    const question = "Explain step by step how looping an LP position works on Avana, with the risks at each step"
    expect(teachingNotes(question, { intent: "education", readDocs: true })).toContain(AVANA_FLOWS_NOTE)
    // "I can't give the exact timing or liquidation point without the applicable borrowing rate": a risk question works it out.
    expect(teachingNotes("When would my Leverage position be liquidated?", { intent: "risk", readDocs: false })).toEqual([AVANA_FLOWS_NOTE])
    expect(AVANA_FLOWS_NOTE).toContain('Never say you do not have the exact steps, the transaction sequence or "that market\'s details"')
    expect(AVANA_FLOWS_NOTE).toContain("never say you need the rate or the market's parameters when the data has them")
    // A market question gets neither note, and a detail neither the docs nor the data cover still gets one short line.
    expect(teachingNotes("USDC deposit APY", { intent: "market", readDocs: false })).toEqual([])
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("Only a detail that neither covers gets the one short line")
  })
})

// "What is impermanent loss? Explain it with a worked example" got three plain paragraphs, from pool rows.
describe("a teaching question", () => {
  test.each(["What is impermanent loss? Explain it with a worked example", "Explain how concentrated liquidity works"])("reads the docs, not pool rows: %s", (question) => {
    expect(routeAskAITurn(question)).toMatchObject({ tools: ["search_avana_knowledge"], intent: "education" })
  })

  test.each(["What is the TVL of the WETH/USDC pool?", "Explain impermanent loss on the USDC/USDT pool"])("a named pool keeps its figures: %s", (question) => {
    expect(routeAskAITurn(question).tools).toEqual(["search_markets"])
  })

  test.each([
    "What is impermanent loss? Explain it with a worked example",
    "Explain step by step how looping an LP position works on Avana",
    "Walk me through borrowing against an LP",
    "Give me a guide to Umbrella",
    "Explícame la pérdida impermanente con un ejemplo",
  ])("is shaped with headings, numbered steps and a table of the figures: %s", (question) => {
    expect(asksTeaching(question)).toBe(true)
    expect(teachingNotes(question, { intent: "education", readDocs: true })).toContain(TEACHING_NOTE)
  })

  test.each(["What is impermanent loss?", "What is the USDC deposit APY?", "How does Umbrella work?"])("a simple question stays short: %s", (question) => {
    expect(asksTeaching(question)).toBe(false)
    expect(teachingNotes(question, { intent: "education", readDocs: true })).not.toContain(TEACHING_NOTE)
  })

  test("the teaching shape: headings, a numbered list, a table of compared figures, a takeaway", () => {
    expect(TEACHING_NOTE).toMatch(/two to four short "##" headings/)
    expect(TEACHING_NOTE).toMatch(/the steps as a numbered list \(1\., 2\., 3\.\)/)
    expect(TEACHING_NOTE).toMatch(/a compact markdown table of just those figures\. Close with one plain takeaway line/)
  })
})
