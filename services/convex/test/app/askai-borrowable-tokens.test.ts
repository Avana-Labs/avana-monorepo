// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import {
  STANDING_CONTEXT_NOTE,
  borrowableTokens,
  portfolioForQuestion,
  sandboxBorrowCapacity,
  sandboxPortfolio,
  standingContext,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"
import { englishTopicTerms, searchAvanaCorpus } from "../../convex/askAIRag"

type MarketRow = NonNullable<SandboxSnapshot["markets"]>[number]

const loan = {
  venue: "Uniswap v4 Stable",
  marketId: "uni-v4-gho-usdc",
  pair: "GHO / USDC",
  collateralUsd: 50_000,
  debtUsd: 2_000,
  availableUsd: 40_638.26,
  healthFactor: 3.1,
  lends: ["GHO", "USDC", "USDT"],
  debts: [{ symbol: "GHO", assetId: "gho", usd: 2_000 }],
}

const borrowRow = (name: string, spoke: string): MarketRow => ({ kind: "borrow", name, slug: `${spoke}-${name}`.toLowerCase(), spoke, borrowApyPct: 5 })

const snapshot = (over: Partial<SandboxSnapshot> = {}) =>
  ({
    asOf: 1_766_000_000_000,
    netValueUsd: 48_000,
    walletUsd: 0,
    suppliedUsd: 0,
    borrowedUsd: 2_000,
    availableToBorrowUsd: 40_638.26,
    wallet: [],
    lend: [],
    loops: [],
    borrow: [loan],
    ...over,
  }) as unknown as SandboxSnapshot

describe("which tokens can be borrowed", () => {
  it("each Borrow account's read names the tokens its market lends", () => {
    const standing = standingContext(snapshot()) as { borrow: Array<Record<string, unknown>> }
    expect(standing.borrow[0]!.lends).toEqual(["GHO", "USDC", "USDT"])
    const collateral = (sandboxPortfolio(snapshot()).borrow as Array<Record<string, unknown>>).find((row) => row.state === "collateral")
    expect(collateral?.lends).toEqual(["GHO", "USDC", "USDT"])
    expect(sandboxBorrowCapacity(snapshot()).borrowPositions[0]).toMatchObject({ lends: ["GHO", "USDC", "USDT"] })
  })

  it("\"list 3 tokens I could borrow\" reads the portfolio, whose Borrow rows keep the tokens", () => {
    const prompt = "ok, back to English: list 3 tokens I could borrow."
    expect(routeAskAITurn(prompt).tools).toEqual(["read_portfolio"])
    const read = portfolioForQuestion(sandboxPortfolio(snapshot()), prompt) as { borrow: Array<Record<string, unknown>> }
    expect(read.borrow.find((row) => row.state === "collateral")?.lends).toEqual(["GHO", "USDC", "USDT"])
  })

  it("the Borrow markets' tokens, the accounts' own first, each once", () => {
    const markets = [borrowRow("usdc", "Uniswap v4 Stable"), borrowRow("WBTC", "Curve Stable"), borrowRow("WBTC", "Uniswap v4 Stable"), { kind: "earn", name: "DAI", slug: "dai" } as MarketRow]
    expect(borrowableTokens(snapshot({ markets }))).toEqual(["GHO", "USDC", "USDT", "WBTC"])
    expect((standingContext(snapshot({ markets })) as Record<string, unknown>).borrowableTokens).toEqual(["GHO", "USDC", "USDT", "WBTC"])
  })

  it("with nothing pledged, a chain tab's page rows still name them", () => {
    const standing = standingContext(snapshot({ borrow: [], source: "wallet" }), [borrowRow("GHO", "Uniswap v4 Stable"), borrowRow("USDC", "Uniswap v4 Stable")]) as Record<string, unknown>
    expect(standing.borrowableTokens).toEqual(["GHO", "USDC"])
    expect((standingContext(snapshot({ borrow: [] })) as Record<string, unknown>).borrowableTokens).toBeUndefined()
  })

  it("the model is told to name them, never that it cannot tell which", () => {
    expect(STANDING_CONTEXT_NOTE).toMatch(/lends lists the tokens that account can borrow/)
    expect(STANDING_CONTEXT_NOTE).toMatch(/borrowableTokens every token the Borrow markets lend/)
    expect(STANDING_CONTEXT_NOTE).toMatch(/never say you cannot tell or verify which/)
  })
})

describe("how borrowing against an LP works, in any language", () => {
  it.each(["Bagaimana cara kerja pinjaman dengan jaminan LP?", "¿Cómo funciona un préstamo con garantía LP?", "LP抵押借款是怎么运作的？"])("%s finds the borrowing docs", (prompt) => {
    expect(englishTopicTerms(prompt)).toEqual(expect.arrayContaining(["borrow", "collateral", "pledge"]))
    expect(searchAvanaCorpus(prompt, 3).entries.some((entry) => /What can I borrow\?/.test(entry.text))).toBe(true)
  })

  it("Avana's own rules are explained, never disclaimed", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Avana's own products and rules \(borrowing against a pledged LP/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/never add that you cannot confirm, verify or be sure of how Avana works/)
  })
})
