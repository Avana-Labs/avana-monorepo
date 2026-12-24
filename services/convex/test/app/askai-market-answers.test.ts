// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI data fixes from the 23 Dec Sandbox and Sepolia QA run (A1 to A9).
import { describe, expect, it } from "vitest"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { aaveToolArgsFromPrompt, routeAaveTool } from "../../convex/lib/askAI/aaveRouting"
import { actionAskFromPrompt, resolveActionAsk } from "../../convex/lib/askAI/actionIntent"
import {
  portfolioForQuestion,
  sandboxMarkets,
  sandboxPortfolio,
  sandboxStress,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"
import { labelledMarketRow } from "../../convex/askAITools"
import { compactMarketContext, compactPortfolioContext } from "../../convex/askAIAgent"

const BASE: SandboxSnapshot = {
  asOf: 1_797_000_000_000,
  netValueUsd: 50_000,
  walletUsd: 1_000,
  suppliedUsd: 10_000,
  borrowedUsd: 5_000,
  availableToBorrowUsd: 2_000,
  wallet: [{ symbol: "USDC", amount: 1_000, valueUsd: 1_000 }],
  lend: [
    { symbol: "USDC", amount: 6_000, valueUsd: 6_000, apyPct: 3.63 },
    { symbol: "GHO", amount: 4_000, valueUsd: 4_000, apyPct: 4.06 },
  ],
  borrow: [
    {
      venue: "Balancer Weighted",
      marketId: "bal-weighted",
      pair: "80/20 AURA/WETH",
      collateralUsd: 4_380.57,
      debtUsd: 1_000,
      availableUsd: 500,
      healthFactor: 2,
      debts: [{ symbol: "DAI", usd: 1_000, aprPct: 4 }],
    },
  ],
  loops: [
    { pair: "Smart Loop · ETH / wstETH", collateralUsd: 30_000, debtUsd: 20_000, debtSymbol: "ETH", leverage: 3, healthFactor: 1.4, marketId: "eth-wsteth--eth" },
  ],
  umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 100 }],
}

describe("A1: the Earn supply APY is a market read", () => {
  it("routes a token's supply APY question to the markets, not the docs", () => {
    expect(routeAskAITurn("What is the USDC supply APY on Earn?").tools).toEqual(["search_markets"])
    expect(routeAskAITurn("What's the WBTC borrow rate?").tools).toEqual(["search_markets"])
    // An explanation stays one.
    expect(routeAskAITurn("What is an APY?").tools).toEqual(["search_avana_knowledge"])
  })

  it("keeps the named token's Earn row when a borrow question ranks the Spokes first", () => {
    const markets = [
      ...Array.from({ length: 12 }, (_, i) => ({ kind: "borrow" as const, name: "USDC", slug: `s${i}:usdc`, spoke: `Spoke ${i}`, borrowAprPct: 1 + i / 10 })),
      { kind: "earn" as const, name: "USDC", slug: "usdc", supplyApyPct: 3.6283, suppliedUsd: 47_821_479 },
    ]
    const answer = sandboxMarkets({ ...BASE, markets }, "What are the USDC borrow and supply rates?")!
    // Every USDC Spoke is listed, and the Earn row after them (7 of 16 Spokes showed under the old 8-row cut).
    expect(answer.markets).toHaveLength(13)
    expect(answer.markets.at(-1)).toMatchObject({ kind: "earn", slug: "usdc", supplyApyPct: 3.6283 })
    const sixteen = [
      ...Array.from({ length: 16 }, (_, i) => ({ kind: "borrow" as const, name: "USDC", slug: `s${i}:usdc`, spoke: `Spoke ${i}`, borrowAprPct: 1 + i / 10 })),
      { kind: "borrow" as const, name: "WETH", slug: "s0:weth", spoke: "Spoke 0", borrowAprPct: 0.5 },
      { kind: "earn" as const, name: "USDC", slug: "usdc", supplyApyPct: 3.6283 },
    ]
    const rates = sandboxMarkets({ ...BASE, markets: sixteen }, "USDC rates")!.markets
    expect(rates.filter((row) => row.kind === "borrow" && row.name === "USDC")).toHaveLength(16)
    expect(rates.some((row) => row.name === "WETH")).toBe(false)
    // "All Spokes" with no token lists every borrow row.
    expect(sandboxMarkets({ ...BASE, markets: sixteen }, "Borrow rates on all Spokes")!.markets).toHaveLength(17)
    // A supply question puts it first.
    expect(sandboxMarkets({ ...BASE, markets }, "What is the USDC supply APY on Earn?")!.markets[0]).toMatchObject({ kind: "earn" })
  })
})

describe("A2: Loop rows carry the net APY, its leverage and the borrow APY", () => {
  const loops = [
    { kind: "loop" as const, name: "WBTC / cbBTC", slug: "wbtc-cbbtc--cbbtc", netApyPct: 20.1, targetLeverage: 3.67, borrowApyPct: 0.27 },
    { kind: "loop" as const, name: "ETH / USDT", slug: "eth-usdt--usdt", netApyPct: 83.1, targetLeverage: 2.55, borrowApyPct: 3.77 },
    { kind: "loop" as const, name: "ETH / GHO", slug: "eth-gho--gho", netApyPct: 70.2, targetLeverage: 2.61, borrowApyPct: 5.17 },
  ]

  it("ranks Loops by net APY and never names their borrow cost an APY", () => {
    const answer = sandboxMarkets({ ...BASE, markets: loops }, "Which Loop market has the highest net APY, at what leverage, and what does it cost to borrow?")!
    expect(answer.markets.map((row) => row.name)).toEqual(["ETH / USDT", "ETH / GHO", "WBTC / cbBTC"])
    expect(answer.markets[0]).toMatchObject({ netApyPct: 83.1, apyPct: 83.1, targetLeverage: 2.55, borrowApyPct: 3.77 })
    for (const row of answer.markets) expect(row).not.toHaveProperty("borrowAprPct")
    expect(String(answer.note)).toMatch(/borrow APY, never an APY/)
    // "The cheapest loop" ranks by what it costs to borrow.
    expect(sandboxMarkets({ ...BASE, markets: loops }, "What is the cheapest loop to borrow on?")!.markets[0]!.name).toBe("WBTC / cbBTC")
  })

  it("reads a tab from before 23 Dec, whose Loop borrow APY came as borrowAprPct, as the APY it is", () => {
    const answer = sandboxMarkets({ ...BASE, markets: [{ kind: "loop", name: "ETH / GHO", slug: "eth-gho--gho", borrowAprPct: 5.04 }] }, "loop rates")!
    expect(answer.markets[0]).toMatchObject({ borrowApyPct: 5.04 })
    expect(answer.markets[0]).not.toHaveProperty("borrowAprPct")
  })
})

describe("A2b: Borrow rows carry the Borrow page's APY and risk premium (22 Dec review: 4.90% APY on every GHO Spoke)", () => {
  const spokes = [
    { kind: "borrow" as const, name: "GHO", slug: "a:gho", spoke: "Aerodrome Slipstream", borrowApyPct: 5.02, riskPremiumPct: 2.54 },
    { kind: "borrow" as const, name: "GHO", slug: "b:gho", spoke: "Uniswap v3 Stable", borrowApyPct: 4.98, riskPremiumPct: 0.51 },
  ]

  it("sends each Spoke's borrow APY and premium, never an APY, cheapest APY first", () => {
    const answer = sandboxMarkets({ ...BASE, markets: spokes }, "What does it cost to borrow GHO?")!
    expect(answer.markets.map((row) => row.slug)).toEqual(["b:gho", "a:gho"])
    expect(answer.markets[1]).toMatchObject({ borrowApyPct: 5.02, riskPremiumPct: 2.54, venueLabel: "Aerodrome Slipstream" })
    for (const row of answer.markets) expect(row).not.toHaveProperty("borrowAprPct")
    expect(String(answer.note)).toMatch(/borrow APY the Borrow page shows/)
    // What the model reads keeps both figures.
    const context = compactMarketContext(answer) as { markets: Array<Record<string, unknown>> }
    expect(context.markets[0]).toMatchObject({ borrowApyPct: 4.98, riskPremiumPct: 0.51 })
  })

  it("still reads a tab from before the APY, whose Spoke rate came as borrowAprPct", () => {
    const answer = sandboxMarkets({ ...BASE, markets: [{ kind: "borrow", name: "GHO", slug: "a:gho", borrowAprPct: 4.9 }] }, "GHO borrow rate")!
    expect(answer.markets[0]).toMatchObject({ borrowAprPct: 4.9 })
  })
})

describe("A5: a list of one product lists only it, with its rate", () => {
  it("answers 'all my Earn deposits with APY' with the Earn rows alone", () => {
    const payload = portfolioForQuestion(sandboxPortfolio(BASE), "table of all my Earn deposits with APY")
    expect(payload.lend.map((row) => [row.symbol, row.apyPct])).toEqual([["USDC", 3.63], ["GHO", 4.06]])
    expect([payload.borrow, payload.loops, payload.umbrella, payload.liquid]).toEqual([[], [], [], []])
    expect(payload.totals.netValueUsd).toBe(50_000)
    expect((payload as { focus?: string }).focus).toMatch(/Only the Earn rows/)
    // Every row for a question about everything, or about two products.
    expect(portfolioForQuestion(sandboxPortfolio(BASE), "show all my positions").borrow.length).toBeGreaterThan(0)
    expect(portfolioForQuestion(sandboxPortfolio(BASE), "list my Earn deposits and loops").loops).toHaveLength(1)
    // A Borrow list keeps the LPs that could be pledged.
    const lps = { ...BASE, walletLps: [{ pair: "USDC / USDT", venue: "Uniswap v4", marketId: "m1", valueUsd: 500, canBorrowUsd: 400 }] }
    expect((portfolioForQuestion(sandboxPortfolio(lps), "which LPs can I pledge as collateral?") as { unpledgedLps?: unknown[] }).unpledgedLps).toHaveLength(1)
    expect(portfolioForQuestion(sandboxPortfolio(lps), "show all my Earn deposits")).not.toHaveProperty("unpledgedLps")
  })

  it("keeps each row's rate in the on-chain answer the model reads", () => {
    const chain = { ...sandboxPortfolio({ ...BASE, source: "wallet" }), simulated: false }
    const context = compactPortfolioContext(chain) as { lend: Array<{ apyPct?: number }>; borrow: Array<{ aprPct?: number }> }
    expect(context.lend.map((row) => row.apyPct)).toEqual([3.63, 4.06])
    expect(context.borrow.find((row) => row.aprPct !== undefined)?.aprPct).toBe(4)
  })
})

describe("A6: the stress test reads weighted pools and correlated loops", () => {
  it("moves an 80/20 AURA/WETH LP by its 20% WETH, and says an ETH fall cannot liquidate an ETH-debt ETH loop", () => {
    const { stress } = sandboxStress(BASE, [{ symbol: "ETH", change: -0.3 }])
    const weighted = stress.positions.find((row) => row.where.includes("AURA"))!
    expect(weighted.exposed).toBe(true)
    // 0.7 ** 0.2 = 0.9312: the LP loses about 6.9%, never stays at $4,380.57.
    expect(weighted.collateralAfterUsd).toBeCloseTo(4_380.57 * 0.7 ** 0.2, 1)
    const loop = stress.positions.find((row) => row.where.includes("wstETH"))!
    expect(loop.healthFactorAfter).toBe(loop.healthFactorBefore)
    expect(loop).not.toHaveProperty("liquidationFallPct")
    expect((loop as { liquidationNote?: string }).liquidationNote).toBe("A fall in ETH alone cannot liquidate it: its debt falls with it.")
  })
})

describe("A7: Umbrella unstake and comparing with Aave", () => {
  it("opens the Umbrella unstake card and states the cooldown", () => {
    const ask = actionAskFromPrompt("unstake all my GHO from Umbrella right now")!
    const resolved = resolveActionAsk(ask, BASE)
    expect(resolved.kind).toBe("card")
    if (resolved.kind !== "card") return
    expect(resolved.proposal).toMatchObject({ product: "umbrella", kind: "unstake", assetId: "gho" })
    expect(resolved.shown.cooldown).toMatch(/finished cooldown/)
  })

  it("compares a loop with Aave's market for the token, never the user's Aave position", () => {
    expect(routeAaveTool("compare my ETH/GHO loop to holding ETH on Aave")).toBe("get_reserve_details")
    expect(aaveToolArgsFromPrompt("get_reserve_details", "compare my USDC/GHO loop to holding GHO on Aave")).toEqual({ symbol: "GHO" })
    expect(aaveToolArgsFromPrompt("get_reserve_details", "compare my ETH/GHO loop to holding ETH on Aave")).toEqual({ symbol: "WETH" })
    // Their own Aave positions are still read when asked for.
    expect(routeAaveTool("My Aave vs Avana positions")).toBe("read_aave_positions")
    expect(routeAaveTool("What are my Aave holdings?")).toBe("read_aave_positions")
  })
})

describe("A9: chain market rows are named by Hub or Spoke and network", () => {
  const world = { content: [] } as unknown as Parameters<typeof labelledMarketRow>[0]
  it("names a Sepolia Earn row by its Hub and a Spoke row as a Spoke, at its borrow APY only", () => {
    expect(labelledMarketRow(world, { scope: "lend", chainId: 11155111, hubLabel: "ethereum", supplyApyPct: 2.42 })).toMatchObject({
      venueLabel: "Earn · Ethereum Sepolia Hub",
      supplyApyPct: 2.42,
    })
    const spoke = labelledMarketRow(world, { scope: "asset", chainId: 11155111, hubLabel: "ethereum", spokeId: "0xabc", supplyApyPct: 2.42 })
    expect(spoke).toMatchObject({ venueLabel: "Spoke · Ethereum Sepolia Hub" })
    expect(spoke).not.toHaveProperty("supplyApyPct")
    const named = { content: [{ scope: "spoke", chainId: 11155111, key: "0xabc", name: "Sepolia Ethereum USDC Spoke" }] } as unknown as typeof world
    expect((labelledMarketRow(named, { scope: "asset", chainId: 11155111, spokeId: "0xabc" }) as { venueLabel?: string }).venueLabel).toBe("Sepolia Ethereum USDC Spoke")
  })
})

describe("live check, 22 Dec: rate questions in plain words read the markets", () => {
  it.each([
    "USDC: what does Earn pay, and what does it cost to borrow USDC on each Spoke?",
    "What does Earn pay on USDC?",
    "Which loop pays the most?",
    "How much does it cost to borrow USDC?",
  ])("routes %s to the market search", (question) => {
    expect(routeAskAITurn(question).tools).toEqual(["search_markets"])
  })

  it("still explains a term without reading the markets", () => {
    expect(routeAskAITurn("What is an APY?").tools).not.toContain("search_markets")
  })
})
