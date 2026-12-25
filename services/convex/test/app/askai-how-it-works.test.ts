// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// How Avana works, asked about one's own things, is answered from the docs; a token's recent move from its price.

import { describe, expect, test } from "vitest"
import { searchAvanaCorpus } from "../../convex/askAIRag"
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
