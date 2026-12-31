// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Sandbox questions (app.avana.cc/ask, the starter wallet): five questions answered wrong.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"
import { NO_CARD_NOTE, SANDBOX_REFERENCE_NOTE, answersWithoutCard, compactMarketContext, compactPortfolioContext } from "../../convex/askAIAgent"
import { asksOtherProtocol, toCentsTotals } from "../../convex/askAITools"
import { asksHoldingsOverview, classifyAskAIDomain, isLoopRequest, isPledgeRequest, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { loopProposal, pledgeAnswer, type PledgedLp, type UnpledgedLp } from "../../convex/lib/askAI/pledge"
import {
  pairSymbols,
  pairWeights,
  sandboxMarkets,
  sandboxPledgeTargets,
  sandboxPortfolio,
  sandboxStress,
  shocksFromPrompt,
  withoutChainMarkets,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"

const modules = import.meta.glob("../../convex/**/*.*s")
function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

const lp = (pair: string, valueUsd: number, index: number) => ({ pair, venue: "Uniswap v3", marketId: `m-${index}`, valueUsd, canBorrowUsd: valueUsd / 2 })

/** The starter wallet as its Portfolio read on 22 Dec: net value $1,058,092.25, 43 unpledged LPs (the tab sends 40). */
const STARTER: SandboxSnapshot = {
  asOf: 1_797_900_000_000,
  netValueUsd: 1_058_092.25,
  walletUsd: 145_098.32,
  suppliedUsd: 300_000,
  borrowedUsd: 125_000,
  availableToBorrowUsd: 21_978.76,
  lowestHealthFactor: 1.8,
  wallet: [{ symbol: "GHO", amount: 145_098.32, valueUsd: 145_098.32 }],
  lend: [
    { symbol: "USDC", amount: 150_000, valueUsd: 150_000, apyPct: 4.58 },
    { symbol: "GHO", amount: 150_000, valueUsd: 150_000, apyPct: 5.1 },
  ],
  umbrella: [{ symbol: "GHO", amount: 12_993.93, valueUsd: 12_993.93 }],
  borrow: [
    { venue: "Balancer Stable", marketId: "bal-stable-eurc-usdc", pair: "EURC / USDC", collateralUsd: 31_899.48, debtUsd: 0, availableUsd: 21_978.76, debts: [] },
  ],
  loops: [
    { pair: "Blue-chip Loop · ETH / GHO", collateralUsd: 250_000, debtUsd: 100_000, debtSymbol: "GHO", leverage: 1.67, healthFactor: 1.8, marketId: "eth-gho--gho" },
    { pair: "Stable Loop · USDC / GHO", collateralUsd: 125_000, debtUsd: 25_000, debtSymbol: "GHO", leverage: 1.25, healthFactor: 4.2, marketId: "usdc-gho--gho" },
  ],
  walletLps: [
    ...Array.from({ length: 25 }, (_, i) => lp("WETH / USDC", 10_000 - i, i)),
    ...Array.from({ length: 14 }, (_, i) => lp("USDT / DAI", 5_000 - i, 100 + i)),
    lp("USDC / DAI", 120, 200),
  ],
  walletLpTotals: { count: 43, valueUsd: 318_100.52, canBorrowUsd: 150_000 },
  markets: [
    { kind: "borrow", name: "WBTC", slug: "uni-v2:wbtc", spoke: "Uniswap v2", borrowAprPct: 7.28, borrowedUsd: 2_192_408, drawCapUsd: 2_914_077, utilizationPct: 75.24 },
    { kind: "borrow", name: "WBTC", slug: "uni-v3-bluechip:wbtc", spoke: "Uniswap v3 Blue-Chip", borrowAprPct: 3.63, borrowedUsd: 4_966_673, drawCapUsd: 7_162_760, utilizationPct: 69.34 },
    { kind: "borrow", name: "cbBTC", slug: "aero:cbbtc", spoke: "Aerodrome Slipstream Blue-Chip", borrowAprPct: 3.53, borrowedUsd: 1_317_315, drawCapUsd: 2_273_192 },
    { kind: "earn", name: "WBTC", slug: "wbtc", supplyApyPct: 0.4, suppliedUsd: 20_000_000 },
    { kind: "loop", name: "ETH / GHO", slug: "eth-gho--gho", spoke: "Uniswap v4 Loop Blue-Chip", borrowAprPct: 4.03, maxLeverage: 3.84 },
    { kind: "loop", name: "WBTC / USDT", slug: "wbtc-usdt--usdt", borrowAprPct: 5 },
  ],
}

describe("1: net value, health factor and every kind of position", () => {
  const question = "What is my net value, health factor and total borrowed? List each kind of position"

  it("is a risk question that also reads the portfolio", () => {
    expect(routeAskAITurn(question)).toMatchObject({ intent: "risk", tools: ["read_position_risk"] })
    expect(asksHoldingsOverview(question)).toBe(true)
    expect(asksHoldingsOverview("What's my health factor?")).toBe(false)
  })

  it("gives the Portfolio's net value and every kind of position, never collateral minus debt", () => {
    const portfolio = sandboxPortfolio(STARTER)
    const totals = toCentsTotals(portfolio.totals)
    expect(totals.netValueUsd).toBe(1_058_092.25)
    expect(totals.totalDebtUsd).toBe(125_000)
    expect(totals.lendNetValueUsd).toBe(300_000)
    expect(totals.umbrellaNetValueUsd).toBe(12_993.93)
    // Wallet tokens and unpledged LPs: what the net value holds beyond Earn, Borrow, Loop and Umbrella.
    expect(totals.liquidNetValueUsd).toBe(463_198.84)
    const context = compactPortfolioContext(portfolio) as Record<string, unknown[]>
    for (const kind of ["lend", "borrow", "loops", "umbrella", "liquid", "unpledgedLps"]) expect(context[kind]?.length).toBeGreaterThan(0)
    // All 43 LPs are counted, not the 40 rows the tab sends.
    expect((portfolio as Record<string, unknown>).unpledgedLpTotals).toEqual({ count: 43, valueUsd: 318_100.52, canBorrowIfPledgedUsd: 150_000 })
  })
})

describe("2: a question in Spanish (and the other languages) about the wallet's own Earn", () => {
  it.each([
    "¿Cuánto tengo depositado en Earn y qué APY estoy ganando?",
    "Quanto eu tenho depositado no Earn?",
    "Combien j'ai déposé dans Earn ?",
    "Wie viel habe ich in Earn eingezahlt?",
    "Hoeveel heb ik in Earn gestort?",
    "Earn'de ne kadar yatırdım?",
    "Berapa saldo saya di Earn?",
    "Сколько у меня в Earn?",
    "我在 Earn 存了多少?",
    "私の Earn の残高は?",
    "내 Earn 잔액은 얼마야?",
    "كم لدي في Earn؟",
    "मेरा Earn बैलेंस कितना है?",
  ])("reads the portfolio: %s", (question) => {
    expect(routeAskAITurn(question)).toMatchObject({ intent: "position", tools: ["read_portfolio"] })
  })

  it.each([
    "¿Cuál es el precio de ETH?",
    "What is the best USDC supply APY?",
    "Explain APY",
    "What is the APY on EU stablecoins?",
    "What's the borrow param for WBTC?",
  ])(
    "leaves a question about no one's money where it was: %s",
    (question) => {
      expect(routeAskAITurn(question).tools).not.toContain("read_portfolio")
    },
  )
})

describe("3: Borrow and Loop cards", () => {
  const unpledged = sandboxPledgeTargets(STARTER).unpledgedLps as UnpledgedLp[]
  const pledged = sandboxPledgeTargets(STARTER).pledgedLps as PledgedLp[]

  it("sees every unpledged LP the tab sent and the pledged ones", () => {
    expect(unpledged).toHaveLength(40)
    expect((sandboxPortfolio(STARTER) as Record<string, unknown>).unpledgedLps).toHaveLength(20)
    expect(pledged).toEqual([expect.objectContaining({ pair: "EURC / USDC", marketId: "bal-stable-eurc-usdc" })])
  })

  it("borrows against an LP that is already pledged, on its own account", () => {
    for (const question of ["Borrow 100 GHO against my EURC / USDC LP", "Now borrow 100 GHO against my EURC / USDC LP"]) {
      expect(isPledgeRequest(question)).toBe(true)
      const answer = pledgeAnswer(question, unpledged, pledged)
      expect(answer).toMatchObject({
        kind: "card",
        pledged: true,
        proposal: { product: "borrow", kind: "borrow", marketId: "bal-stable-eurc-usdc", assetId: "gho", amount: "100" },
      })
    }
  })

  it("finds a named LP past the 20 an answer lists", () => {
    const answer = pledgeAnswer("Borrow 100 GHO against my USDC/DAI LP", unpledged, pledged)
    expect(answer).toMatchObject({ kind: "card", proposal: { marketId: "m-200", kind: "borrow" } })
  })

  it("never swaps in another pool when the named one is not held", () => {
    expect(pledgeAnswer("Borrow 100 GHO against my wstETH / WETH LP", unpledged, pledged)).toEqual({ kind: "none" })
    // A pledged LP is used only when the question names it.
    expect(pledgeAnswer("Borrow 100 GHO against my wstETH / WETH LP", [], pledged)).toEqual({ kind: "none" })
  })

  it("opens the Loop card on the pair named, on the wallet's own loop first", () => {
    const question = "Loop ETH / GHO at 2x using 1 ETH"
    expect(isLoopRequest(question)).toBe(true)
    expect(routeAskAITurn(question).tools).toEqual(["propose_action"])
    const markets = [
      { pair: "Blue-chip Loop · ETH / GHO", marketId: "eth-gho--gho", held: true },
      { pair: "GHO / ETH", marketId: "gho-eth--eth", held: false },
      { pair: "ETH / GHO", marketId: "eth-gho--gho", held: false },
    ]
    expect(loopProposal(question, markets)).toEqual({
      pair: "Blue-chip Loop · ETH / GHO",
      proposal: { proposed: true, type: "action", product: "loop", kind: "loop", marketId: "eth-gho--gho", leverage: "2", label: "Blue-chip Loop · ETH / GHO", confirm: "wallet" },
    })
    expect(loopProposal("Loop AAVE / USDC at 2x", markets)).toBeNull()
    expect(isLoopRequest("How does Loop work?")).toBe(false)
  })

  it("reads the multiple before the word loop: \"Open a 2x loop on USDC / USDT with 1,000 USDC\"", () => {
    const question = "Open a 2x loop on USDC / USDT with 1,000 USDC"
    expect(isLoopRequest(question)).toBe(true)
    expect(isLoopRequest("Start a 3x loop on ETH / GHO")).toBe(true)
    expect(routeAskAITurn(question).tools).toEqual(["propose_action"])
    const markets = [{ pair: "Stable Loop · USDC / USDT", marketId: "usdc-usdt--usdt", held: false }]
    expect(loopProposal(question, markets)?.proposal).toMatchObject({ marketId: "usdc-usdt--usdt", leverage: "2" })
    expect(isLoopRequest("What is a 2x loop on a stable pair?")).toBe(false)
    // The product's name today reads the same way.
    expect(isLoopRequest("Open a 2x leverage on USDC / USDT with 1,000 USDC")).toBe(true)
    expect(isLoopRequest("Leverage ETH / GHO at 2x")).toBe(true)
    expect(isLoopRequest("How does Leverage work?")).toBe(false)
    expect(isLoopRequest("What is a 2x leverage on a stable pair?")).toBe(false)
  })

  it("tells every answer without a card that none is shown", () => {
    expect(answersWithoutCard(undefined, [])).toBe(true)
    expect(answersWithoutCard(undefined, ["propose_action"])).toBe(false)
    expect(answersWithoutCard({ financialKind: "portfolio" }, ["propose_action"])).toBe(true)
    expect(answersWithoutCard({ financialKind: "action" }, ["propose_action"])).toBe(false)
    expect(NO_CARD_NOTE).toMatch(/Never say there is a card/)
  })
})

describe("4: the cheapest place to borrow WBTC, from the Sandbox's own markets", () => {
  const question = "What is the cheapest place to borrow WBTC right now? Give the Spoke, its borrow APY, how much is borrowed and its draw cap."

  it("is a market question, not an explanation", () => {
    expect(routeAskAITurn(question)).toMatchObject({ intent: "market", tools: ["search_markets"] })
    expect(routeAskAITurn("What is a draw cap on a Spoke?").tools).toEqual(["search_avana_knowledge"])
  })

  it("ranks the WBTC Spokes by borrow APY, with borrowed and draw cap", () => {
    const answer = sandboxMarkets(STARTER, question)!
    expect(answer.simulated).toBe(true)
    expect(answer.markets[0]).toMatchObject({
      slug: "uni-v3-bluechip:wbtc",
      scope: "asset",
      venueLabel: "Uniswap v3 Blue-Chip",
      borrowAprPct: 3.63,
      borrowedUsd: 4_966_673,
      drawCapUsd: 7_162_760,
      tvlUsd: 7_162_760,
    })
    expect(answer.markets[1]).toMatchObject({ slug: "uni-v2:wbtc" })
    // A Loop pair or Earn row naming WBTC comes after the WBTC Spokes, and so does a cheaper cbBTC Spoke.
    const withLoops: SandboxSnapshot = {
      ...STARTER,
      markets: [
        { kind: "loop", name: "cbBTC / WBTC", slug: "cbbtc-wbtc--wbtc", spoke: "Uniswap v4 Loop Smart", borrowAprPct: 3.94 },
        { kind: "loop", name: "WBTC / cbBTC", slug: "wbtc-cbbtc--cbbtc", spoke: "Uniswap v4 Loop Smart", borrowAprPct: 4.38 },
        ...STARTER.markets!,
      ],
    }
    expect(sandboxMarkets(withLoops, question)!.markets.slice(0, 2).map((row) => row.slug)).toEqual([
      "uni-v3-bluechip:wbtc",
      "uni-v2:wbtc",
    ])
    // What the model reads keeps the Spoke figures.
    const context = compactMarketContext(answer) as { markets: Array<Record<string, unknown>>; note: string[] }
    expect(context.markets[0]).toMatchObject({ venueLabel: "Uniswap v3 Blue-Chip", borrowedUsd: 4_966_673, drawCapUsd: 7_162_760 })
    expect(String(context.note)).toMatch(/draw cap/)
  })

  it("leaves an Aave question to Aave's data, and a Sandbox Spoke named after a DEX to the Sandbox", () => {
    expect(asksOtherProtocol("What are Aave's USDC supply and borrow rates on Ethereum?")).toBe(true)
    expect(asksOtherProtocol("Compare Avana and Aave borrow rates for USDC")).toBe(false)
    expect(asksOtherProtocol(question)).toBe(false)
    expect(asksOtherProtocol("Cheapest GHO borrow on the Uniswap v2 Spoke?")).toBe(false)
  })

  it("answers nothing from Sandbox markets for a wallet's chain read or a tab that sent none", () => {
    expect(sandboxMarkets({ ...STARTER, source: "wallet" }, question)).toBeNull()
    expect(sandboxMarkets({ ...STARTER, markets: undefined }, question)).toBeNull()
  })
})

describe("5: if ETH drops 30%, the health factor and the loop liquidated first", () => {
  const question = "If ETH drops 30%, what happens to my health factor, and which loop would be liquidated first?"

  it("is a stress test with the move the question names", () => {
    expect(classifyAskAIDomain(question).intent).toBe("stress_test")
    expect(routeAskAITurn(question).tools).toEqual(["read_position_risk", "stress_position"])
    expect(shocksFromPrompt(question)).toEqual([{ symbol: "ETH", change: -0.3 }])
    // Not every price move is about the wallet.
    expect(classifyAskAIDomain("Why did ETH drop 30% today?").intent).not.toBe("stress_test")
    expect(routeAskAITurn("Tell me when my health factor drops below 5").tools).toContain("create_checkin")
  })

  it("runs on the Sandbox loops and orders them by how near liquidation they are", () => {
    const { stress } = sandboxStress(STARTER, shocksFromPrompt(question))
    const eth = stress.positions.find((row) => row.where.includes("ETH / GHO"))!
    expect(eth.exposed).toBe(true)
    // The loop holds ETH itself, so it falls one for one, and reaches 1 where Portfolio's liquidation price is.
    expect(eth.healthFactorAfter).toBeCloseTo(1.8 * 0.7, 2)
    expect(eth).toMatchObject({ liquidationFallPct: 44.44, liquidationFallOf: "ETH" })
    // The pair leads, so a phone that cuts the name keeps it.
    expect(stress.liquidationOrder[0]).toBe("ETH / GHO · Blue-chip Loop")
  })

  it("values an 80/20 pool by its weights and gives no liquidation fall when the debt falls too", () => {
    expect(pairSymbols("Balancer Weighted LPs · 80/20 AURA/WETH")).toEqual(["aura", "weth"])
    expect(pairWeights("80/20 AURA/WETH")).toEqual([0.8, 0.2])
    expect(pairWeights("ETH / GHO")).toBeUndefined()
    const shot: SandboxSnapshot = {
      ...STARTER,
      borrow: [{ venue: "Balancer Weighted LPs", pair: "80/20 AURA/WETH", collateralUsd: 4_380.57, debtUsd: 0, availableUsd: 0, debts: [] }],
      loops: [{ pair: "Smart Loop · ETH / wstETH", collateralUsd: 42_500, debtUsd: 14_000, debtSymbol: "wstETH", leverage: 1.5, healthFactor: 2.52 }],
    }
    const { stress } = sandboxStress(shot, [{ symbol: "ETH", change: -0.2 }])
    const weighted = stress.positions.find((row) => row.where.includes("AURA"))!
    expect(weighted.collateralAfterUsd).toBeCloseTo(4_380.57 * 0.8 ** 0.2, 1)
    const loop = stress.positions.find((row) => row.where.includes("wstETH"))!
    expect(loop.healthFactorAfter).toBe(2.52)
    expect(loop).not.toHaveProperty("liquidationFallPct")
  })
})

describe("the turn reads (convex)", () => {
  async function turnWith(t: ReturnType<typeof setup>, prompt: string, sandboxSnapshot: SandboxSnapshot) {
    return t.run((ctx) =>
      ctx.db.insert("askAITurns", {
        threadId: "thread-22dec",
        ownerSubject: "ask-guest:22dec",
        clientRequestId: `22dec-${prompt}`,
        promptMessageId: `22dec-${prompt}`,
        prompt,
        sandboxSnapshot,
        status: "running",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
  }

  it("takes a snapshot with the Sandbox markets and LP totals", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:22dec-enqueue" })
    const thread = await guest.mutation(api.askAI.create, {})
    const turn = await guest.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Cheapest place to borrow WBTC?",
      clientRequestId: "22dec-enqueue",
      sandboxSnapshot: STARTER,
    })
    expect(await t.run((ctx) => ctx.db.query("askAITurnSnapshots").withIndex("by_turn", (q) => q.eq("turnId", turn.turnId)).unique())).toMatchObject({ sandboxSnapshot: { markets: STARTER.markets } })
  })

  it("answers a Sandbox market search from the tab's markets, and a price question from the prices", async () => {
    const t = setup()
    const turnId = await turnWith(t, "x", STARTER)
    const markets = await t.query(internal.askAITools.searchMarketsForTurn, { turnId, query: "cheapest place to borrow WBTC" })
    expect(markets).toMatchObject({ simulated: true, dataSource: "sandbox" })
    expect((markets as { markets: Array<{ slug: string }> }).markets[0]?.slug).toBe("uni-v3-bluechip:wbtc")
    const price = await t.query(internal.askAITools.searchMarketsForTurn, { turnId, query: "What is the WBTC price?" })
    expect((price as { simulated?: boolean }).simulated).toBeUndefined()
  })

  it("reads Aave's data for an Aave question, and never shows the chain's Avana markets as the Sandbox's", async () => {
    const t = setup()
    const turnId = await turnWith(t, "x", STARTER)
    const aave = (await t.query(internal.askAITools.searchMarketsForTurn, {
      turnId,
      query: "What are Aave's USDC supply and borrow rates on Ethereum?",
    })) as { simulated?: boolean; markets: unknown[] }
    expect(aave.simulated).toBeUndefined()
    expect(aave.markets).toEqual([])
    expect(withoutChainMarkets({ markets: [{ slug: "usdc" }], providerData: [{ kind: "token_price" }] })).toEqual({
      markets: [],
      providerData: [{ kind: "token_price" }],
    })
    expect(SANDBOX_REFERENCE_NOTE).toMatch(/never say Avana or the Sandbox has no such market or pool/)
  })

  it("lists the wallet's loops and the Sandbox Loop markets for a Loop request", async () => {
    const t = setup()
    const turnId = await turnWith(t, "Loop ETH / GHO at 2x", STARTER)
    const { markets, listed } = await t.query(internal.askAITools.loopMarketsForTurn, { turnId })
    expect(listed).toBe(true)
    expect(markets[0]).toEqual({ pair: "Blue-chip Loop · ETH / GHO", marketId: "eth-gho--gho", held: true })
    expect(markets.some((row) => row.marketId === "wbtc-usdt--usdt")).toBe(true)
    const older = await turnWith(t, "Loop ETH / GHO at 3x", { ...STARTER, markets: undefined })
    expect((await t.query(internal.askAITools.loopMarketsForTurn, { turnId: older })).listed).toBe(false)
  })

  it("reads every LP for a pledge request", async () => {
    const t = setup()
    const turnId = await turnWith(t, "Borrow 100 GHO against my USDC/DAI LP", STARTER)
    const targets = await t.query(internal.askAITools.pledgeTargetsForTurn, { turnId })
    expect(targets.unpledgedLps).toHaveLength(40)
    expect(targets.pledgedLps).toHaveLength(1)
  })
})
