// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What a Sepolia answer is given: the market rows a rate question needs beside a price, Earn rates as the Earn page
// writes them, no fee for an action that cannot run, and whether a token is listed at all.

import { describe, expect, it } from "vitest"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"
import { actionCardGuidance } from "../../convex/lib/askAI/actionIntent"
import { asksMarketFigures } from "../../convex/lib/askAI/moneyWords"
import { pageMarketsAnswer } from "../../convex/lib/askAI/sandboxSnapshot"
import { compactMarketContext } from "../../convex/askAIAgent"

describe("a question that asks a price and a rate", () => {
  // "Compare GHO and USDC borrow on USDC / WETH v4, the USDC deposit APY and the WETH price" was cut to the WETH price.
  it.each([
    "Compare GHO vs USDC borrow on USDC / WETH v4, plus the USDC deposit APY and the WETH price",
    "Quel est le meilleur rendement de dépôt pour un stablecoin, et le prix de l'ETH ?",
    "list every Sepolia Earn market and the WETH price",
  ])("keeps its market rows: %s", (question) => expect(asksMarketFigures(question)).toBe(true))

  it.each(["What is the WETH price?", "How much is ETH worth?"])("is only a price: %s", (question) => expect(asksMarketFigures(question)).toBe(false))
})

describe("a deposit APY", () => {
  const rows = [
    { kind: "earn" as const, name: "USDC", slug: "usdc", supplyApyPct: 2.42, riskPremiumPct: 0.55 },
    { kind: "earn" as const, name: "GHO", slug: "gho", supplyApyPct: 2.38, riskPremiumPct: 0.55 },
  ]

  // One answer said 2.42% and the next 2.97% for the same market.
  it("is written as the Earn page writes it, the premium beside the base, never the two added", () => {
    const note = pageMarketsAnswer(rows, "What is the best stablecoin deposit APY?").note.join(" ")
    expect(note).toContain("USDC 2.42% +0.55%")
    expect(note).not.toContain("2.97%")
    expect(note).not.toMatch(/give the total/)
  })
})

describe("an action that cannot run", () => {
  // "The Avana fee is $4.90 (0.098%)" for a borrow it had just refused as over the limit.
  it("is given no fee", () => {
    const blocked = actionCardGuidance({ avanaFeeUsd: 4.9, avanaFeeRate: "0.098%", blockers: ["over the borrow limit"] }, false)
    expect(blocked).not.toMatch(/Avana fee/)
    expect(blocked).toMatch(/Give no fee/)
    const runs = actionCardGuidance({ avanaFeeUsd: 4.9, avanaFeeRate: "0.098%", blockers: [] }, false)
    expect(runs).toMatch(/Avana fee: \$4\.90 \(0\.098%\)/)
  })
})

describe("whether a token is listed", () => {
  // "I can't confirm whether Avana accepts PEPE": the lists of what is listed were read, then left out of what the answer is given.
  it("reaches the answer with every list", () => {
    const listed = { earn: ["USDC", "GHO"], borrowAgainstLps: ["WBTC / WETH"], leverage: ["USDC / USDT"] }
    const shown = compactMarketContext({ markets: [], providerData: [], listedOnThisNetwork: listed, note: ["listed"] }) as Record<string, unknown>
    expect(shown).toMatchObject({ listedOnThisNetwork: listed, note: ["listed"] })
    expect(compactMarketContext({ pageRows: true, markets: [], providerData: [], listedOnThisNetwork: listed })).toMatchObject({ listedOnThisNetwork: listed })
  })

  it("keeps a collateral row's own borrowed figure", () => {
    const shown = compactMarketContext({ pageRows: true, markets: [{ kind: "borrow", name: "GHO", slug: "gho", collateral: "WBTC / WETH", borrowedUsd: 23_250, assetBorrowedUsd: 9_000 }], providerData: [] }) as {
      markets: Array<Record<string, unknown>>
    }
    expect(shown.markets[0]).toMatchObject({ borrowedUsd: 23_250, assetBorrowedUsd: 9_000 })
  })
})

describe("the follow-up line", () => {
  // 18 answers in a row ended with no follow-up chip: the line was asked for only "when there is a natural next step".
  it("ends every answer but a greeting, a refusal, an error or an action card", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Every answer ends with one/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).not.toMatch(/when there is a natural next step, end with ONE last line/)
  })
})
