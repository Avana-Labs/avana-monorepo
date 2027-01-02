// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { asksRates, oneCardPerRead } from "../../convex/askAIAgent"
import { routeAaveTool } from "../../convex/lib/askAI/aaveRouting"
import { withChainNames } from "../../convex/lib/askAI/aaveTools"
import { actionCardFacts, actionCardGuidance, withLoopLeverage } from "../../convex/lib/askAI/actionIntent"
import { asksSuggestedActions, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { DEFAULT_FEE_RULES } from "../../convex/lib/fees"
import { PRICE_CHART_MAX_POINTS, withLivePrice } from "../../convex/lib/askAI/priceChart"
import type { SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

describe("answers reach the read they need", () => {
  it("a request to see a market opens that market, never the help articles", () => {
    const route = routeAskAITurn("Show the USDC borrow market on Avana")
    expect(route.intent).toBe("market")
    expect(route.tools).not.toContain("search_avana_knowledge")
  })

  it("holdings asked in Spanish read the portfolio", () => {
    const route = routeAskAITurn("Muéstrame mis tenencias")
    expect(route.tools).toContain("read_portfolio")
  })

  it("a reserve named by its token reads that reserve", () => {
    expect(routeAskAITurn("Show the USDC reserve").tools).toContain("search_markets")
    expect(routeAaveTool("Show the USDC reserve on Aave")).toBe("get_reserve_details")
    expect(routeAaveTool("Explain what a reserve is on Aave")).not.toBe("get_reserve_details")
  })

  it("suggested actions read the positions and may propose one card", () => {
    expect(asksSuggestedActions("Suggested actions for my positions")).toBe(true)
    expect(asksSuggestedActions("What does recommended LTV mean? Explain it")).toBe(false)
    const route = routeAskAITurn("Suggested actions for my positions")
    expect(route.tools).toEqual(expect.arrayContaining(["propose_action"]))
    expect(route.tools.some((tool) => tool === "read_portfolio" || tool === "read_position_risk")).toBe(true)
  })

  it("Earn as the product is not a rates question", () => {
    expect(asksRates("How do I withdraw from Earn?")).toBe(false)
    expect(asksRates("What can I earn on USDC?")).toBe(true)
    expect(asksRates("What's the USDC APY?")).toBe(true)
  })
})

describe("Aave hubs read by chain", () => {
  it("names each hub with its chain and drops the raw ID", () => {
    const chains = [{ chainId: 8453, name: "Base" }, { chainId: 1, name: "Ethereum" }]
    const hubs = withChainNames({ hubs: [{ name: "Core", chainId: 8453, tvlUsd: 772_974_222 }, { name: "Core", chainId: "1" }, { name: "Core", chainId: 5042 }] }, chains)
    expect(hubs).toEqual({
      hubs: [
        { name: "Core · Base", chain: "Base", tvlUsd: 772_974_222 },
        { name: "Core · Ethereum", chain: "Ethereum" },
        { name: "Core", chainId: 5042 },
      ],
    })
  })
})

describe("one card per read", () => {
  it("keeps the later of two Aave reads and drops an identical card", () => {
    const all = [
      { kind: "aave_governance", payload: { list: true } },
      { kind: "market", payload: { a: 1 } },
      { kind: "market", payload: { a: 1 } },
      { kind: "aave_governance", payload: { votes: { yes: 1, no: 0 } } },
      { kind: "market", payload: { a: 2 } },
    ]
    expect(all.filter(oneCardPerRead)).toEqual([all[1], all[3], all[4]])
  })
})

describe("the chart ends on the app's price", () => {
  const series = { symbol: "ETH", points: [{ t: 0, v: 1_500 }, { t: 3_600_000, v: 1_578.01 }] }
  it("adds the live price as the latest point", () => {
    expect(withLivePrice(series, [{ symbol: "WETH", priceUsd: 1_591.52 }], 7_200_000).points.at(-1)).toEqual({ t: 7_200_000, v: 1_591.52 })
  })
  it("replaces a last point under a minute old, and keeps the point cap", () => {
    expect(withLivePrice(series, [{ symbol: "ETH", priceUsd: 1_591.52 }], 3_630_000).points).toEqual([{ t: 0, v: 1_500 }, { t: 3_600_000, v: 1_591.52 }])
    const full = { symbol: "ETH", points: Array.from({ length: PRICE_CHART_MAX_POINTS }, (_, i) => ({ t: i * 60_000, v: 1 })) }
    expect(withLivePrice(full, [{ symbol: "ETH", priceUsd: 2 }], PRICE_CHART_MAX_POINTS * 120_000).points).toHaveLength(PRICE_CHART_MAX_POINTS)
  })
  it("leaves the series alone without a live price", () => {
    expect(withLivePrice(series, [{ symbol: "BTC", priceUsd: 60_000 }], 7_200_000)).toBe(series)
    expect(withLivePrice(series, undefined, 7_200_000)).toBe(series)
  })
})

const SNAPSHOT: SandboxSnapshot = {
  asOf: 1,
  netValueUsd: 10_000,
  walletUsd: 0,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableToBorrowUsd: 0,
  prices: [],
  wallet: [],
  lend: [],
  borrow: [],
  loops: [{ pair: "Stable Loop · USDC / USDT", marketId: "usdc-usdt", collateralUsd: 5_000, debtUsd: 0, debtSymbol: "USDT", leverage: 1, healthFactor: 99 }],
  markets: [{ kind: "loop", name: "USDC / USDT", slug: "usdc-usdt", maxLeverage: 10, openingLeverage: 2.17, liquidationThresholdPct: 90 }],
}
const loop = (fields: object) => ({ type: "action" as const, product: "loop", kind: "loop", ...fields })

describe("a held LP's Loop card opens as the Loop page does", () => {
  it("an LP held at 1x opens at the market's opening multiple, with no amount", () => {
    expect(withLoopLeverage(loop({ marketId: "usdc-usdt" }), SNAPSHOT)).toMatchObject({ leverage: "2.17" })
  })
  it("a multiple they named stays", () => {
    expect(withLoopLeverage(loop({ marketId: "usdc-usdt", leverage: "3" }), SNAPSHOT)).toMatchObject({ leverage: "3" })
  })
  it("a loop already above 1x with no amount is left to its slider", () => {
    const looped = { ...SNAPSHOT, loops: [{ ...SNAPSHOT.loops[0]!, debtUsd: 2_500, leverage: 2 }] }
    expect(withLoopLeverage(loop({ marketId: "usdc-usdt" }), looped)).not.toHaveProperty("leverage")
  })
})

describe("the reply's fee is the card's fee", () => {
  it("takes the membership discount off, as the card does", () => {
    const card = loop({ marketId: "usdc-usdt", leverage: "2" })
    const full = actionCardFacts(card, SNAPSHOT, DEFAULT_FEE_RULES).avanaFeeUsd!
    const discounted = actionCardFacts(card, SNAPSHOT, { ...DEFAULT_FEE_RULES, memberDiscountBps: 1 }).avanaFeeUsd!
    expect(discounted).toBeLessThan(full)
    expect(discounted).toBeCloseTo(full * 0.9, 2)
  })

  const swap = (from: string, to: string) => ({ type: "swap" as const, from, to, amount: "100" })
  const member = { ...DEFAULT_FEE_RULES, memberDiscountBps: 0.2 }
  const priced = { ...SNAPSHOT, prices: [{ symbol: "USDC", priceUsd: 0.9999 }, { symbol: "ETH", priceUsd: 1_500 }] }

  it("a swap on a chain takes the router's whole basis points, as the card's fee line does", () => {
    const facts = actionCardFacts(swap("USDC", "GHO"), { ...priced, source: "wallet" }, member)
    expect(facts).toMatchObject({ avanaFeeUsd: 0.09, avanaFeeRate: "0.09%" })
    // The test wallet holds no USDC, so the card is blocked: a swap that can run gives the same fee line.
    expect(actionCardGuidance({ ...facts, blockers: [] }, false)).toContain("Avana fee: $0.09 (0.09%)")
    expect(actionCardGuidance(facts, false)).not.toContain("Avana fee")
  })

  it("a swap in the Sandbox keeps the rate as it is", () => {
    const facts = actionCardFacts(swap("USDC", "GHO"), priced, member)
    expect(facts).toMatchObject({ avanaFeeUsd: 0.1, avanaFeeRate: "0.098%" })
  })

  it("a chain turn whose snapshot the server built takes the router's fee too", () => {
    expect(actionCardFacts(swap("USDC", "GHO"), priced, member, undefined, { chain: true })).toMatchObject({ avanaFeeUsd: 0.09, avanaFeeRate: "0.09%" })
    expect(actionCardFacts(swap("USDC", "GHO"), { ...priced, source: "wallet" }, member, undefined, { chain: false })).toMatchObject({ avanaFeeUsd: 0.1, avanaFeeRate: "0.098%" })
  })

  it("a wrap on a chain pays no fee", () => {
    const facts = actionCardFacts(swap("ETH", "WETH"), { ...priced, source: "wallet" }, member)
    expect(facts.avanaFeeUsd).toBeUndefined()
    expect(facts.avanaFeeRate).toBeUndefined()
  })
})
