// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI's market search ranks rows before it cuts them to the limit.

import { describe, expect, test } from "vitest"
import { marketRowScore, marketsForQuestion } from "../../convex/askAITools"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"

describe("marketRowScore", () => {
  test("puts a USDC row with a borrow APY ahead of supply-only USDC rows for a borrow question", () => {
    const supplyOnly = { symbol: "USDC" }
    const withBorrow = { symbol: "USDC", borrowAprPct: 5.22 }
    const pool = { symbol: "USDC / USDT" }
    const terms = ["usdc", "borrow", "rate"]
    expect(marketRowScore(withBorrow, terms, true)).toBeGreaterThan(marketRowScore(supplyOnly, terms, true))
    expect(marketRowScore(supplyOnly, terms, true)).toBeGreaterThan(marketRowScore(pool, terms, true))
    expect(marketRowScore(withBorrow, terms, false)).toBe(marketRowScore(supplyOnly, terms, false))
  })
})

// "What's the best borrow rate?" names no market, matched no row, and the answer said
// the rate "isn't included in the available market data".
describe("marketsForQuestion", () => {
  const rows = [
    { slug: "lend-usdc", symbol: "USDC", supplyApyPct: 4.1, borrowAprPct: 0, tvlUsd: 5e6 },
    { slug: "usdc-weth", symbol: "USDC / WETH", supplyApyPct: 0, borrowAprPct: 9.6, tvlUsd: 1e6 },
    { slug: "usdc-dai", symbol: "USDC / DAI", supplyApyPct: 0, borrowAprPct: 5.2, tvlUsd: 2e6 },
    { slug: "lend-gho", symbol: "GHO", supplyApyPct: 6.3, borrowAprPct: 0, tvlUsd: 1e6 },
    { slug: "gho-usdc", symbol: "GHO / USDC", supplyApyPct: 0, borrowAprPct: 5.2, tvlUsd: 9e6 },
  ]

  test("answers a borrow question that names no market with the lowest borrow APRs, the deeper market first on a tie", () => {
    const picked = marketsForQuestion(rows, ["best", "borrow", "rate"], { borrow: true, yield: true }, 5)
    expect(picked.map((row) => row.slug)).toEqual(["gho-usdc", "usdc-dai", "usdc-weth"])
  })

  test("answers a yield question that names no market with the highest supply APYs", () => {
    const picked = marketsForQuestion(rows, ["best", "yield"], { borrow: false, yield: true }, 2)
    expect(picked.map((row) => row.slug)).toEqual(["lend-gho", "lend-usdc"])
  })

  test("keeps to the markets a question names", () => {
    const picked = marketsForQuestion(rows, ["gho", "borrow"], { borrow: true, yield: true }, 5)
    expect(picked.map((row) => row.slug)).toEqual(["lend-gho", "gho-usdc"])
  })

  test("lists every row a question names, past the limit: 16 USDC Spokes are 16 rows", () => {
    const spokes = Array.from({ length: 16 }, (_, i) => ({ slug: `usdc-spoke-${i}`, symbol: "USDC", borrowAprPct: 1 + i / 10 }))
    expect(marketsForQuestion(spokes, ["usdc"], { borrow: true, yield: true }, 5)).toHaveLength(16)
  })

  test("returns nothing for a question about neither a market nor a rate", () => {
    expect(marketsForQuestion(rows, ["hello"], { borrow: false, yield: false }, 5)).toEqual([])
  })

  // A Sepolia guest sends no page rows: "Show me the Avana market list" was answered with no list.
  test("lists every market for a question that asks for the markets and names none", () => {
    const picked = marketsForQuestion(rows, ["avana", "list"], { borrow: false, yield: false, list: true }, 5)
    expect(picked.map((row) => row.slug)).toEqual(rows.map((row) => row.slug))
  })
})

describe("routing a request for the market list", () => {
  test.each(["Show me the Avana market list", "What markets does Avana have?", "List all markets", "Which markets are on Avana?"])(
    "searches the markets: %s",
    (question) => {
      expect(routeAskAITurn(question)).toMatchObject({ intent: "market", tools: ["search_markets"] })
    },
  )

  test.each(["What are markets?", "How do markets work on Avana?"])("still explains: %s", (question) => {
    expect(routeAskAITurn(question).tools).not.toEqual(["search_markets"])
  })
})
