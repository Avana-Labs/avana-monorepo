// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Every turn's standing context: the network and the whole position snapshot, whatever the question's route, length or
// language ("Analyze my positions" read "Earn: No positions returned" beside 9 deposits; "Which network am
// I on?" was web-searched; French read "APR 5.15%" and "no access to market data").
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { asksRates, compactPortfolioContext } from "../../convex/askAIAgent"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import {
  assertSandboxSnapshotBounds,
  debtRate,
  earnRate,
  sandboxPortfolio,
  standingContext,
  standingInstructions,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

const deposit = (symbol: string, valueUsd: number, baseApyPct: number, riskPremiumPct: number) => ({
  symbol,
  amount: valueUsd,
  valueUsd,
  apyPct: baseApyPct + riskPremiumPct,
  baseApyPct,
  riskPremiumPct,
})

/** A Sandbox Portfolio: 9 Earn deposits ($299,931), a Borrow account, a Loop, Umbrella and Rewards. */
const sandbox: SandboxSnapshot = {
  asOf: 1_798_000_000_000,
  source: "sandbox",
  timeZone: "Europe/Paris",
  netValueUsd: 1_059_356.11,
  walletUsd: 145_616.69,
  suppliedUsd: 299_931,
  borrowedUsd: 125_000,
  availableToBorrowUsd: 40_000,
  lowestHealthFactor: 1.8,
  lowestHealthWhere: "Uniswap v4 · ETH / USDC",
  wallet: [{ symbol: "ETH", amount: 10, valueUsd: 33_000 }],
  lend: [
    deposit("GHO", 50_000, 4.06, 0.99),
    deposit("USDC", 50_000, 3.63, 0.89),
    deposit("USDT", 40_000, 2.34, 0.5),
    deposit("rETH", 30_000, 1.51, 0.24),
    deposit("cbETH", 30_000, 1.51, 0.39),
    deposit("ETH", 30_000, 1.32, 0.3),
    deposit("DAI", 25_000, 3.1, 0.6),
    deposit("WBTC", 24_931, 0.4, 0.1),
    deposit("crvUSD", 20_000, 3.9, 0.7),
  ],
  borrow: [
    {
      venue: "Uniswap v4",
      pair: "ETH / USDC",
      collateralUsd: 150_000,
      debtUsd: 75_000,
      availableUsd: 20_000,
      healthFactor: 1.8,
      borrowApyPct: 4.5,
      riskPremiumPct: 0.65,
      debts: [{ symbol: "USDC", usd: 75_000, aprPct: 5.02, borrowApyPct: 4.5, riskPremiumPct: 0.65 }],
    },
  ],
  loops: [{ pair: "Stable Loop · USDC / USDT", collateralUsd: 100_000, debtUsd: 50_000, debtSymbol: "USDC", leverage: 1.5, healthFactor: 2.1 }],
  umbrella: [
    { symbol: "GHO", amount: 5_000, valueUsd: 5_000, inCooldown: true, apyPct: 6.61, cooldownEndsAt: 1_798_777_600_000, windowEndsAt: 1_798_950_400_000, rewardsUsd: 11.4 },
    { symbol: "USDC", amount: 8_000, valueUsd: 7_998.47, apyPct: 4.96, rewardsUsd: 18.25 },
  ],
  umbrellaReserves: [
    { symbol: "GHO", apyPct: 6.61, cooldownDays: 20, unstakeWindowDays: 2 },
    { symbol: "USDC", apyPct: 4.96, cooldownDays: 20, unstakeWindowDays: 2 },
  ],
  rewards: { availablePoints: 1_707, earnedPoints: 1_707 },
  prices: [
    { symbol: "ETH", priceUsd: 3_300 },
    { symbol: "USDC", priceUsd: 1 },
  ],
  earnMarkets: [
    { kind: "earn", name: "rETH", slug: "reth", supplyApyPct: 1.51, riskPremiumPct: 0.24, suppliedUsd: 1_900_000, availableUsd: 218_220, utilizationPct: 88.5 },
    { kind: "earn", name: "GHO", slug: "gho", supplyApyPct: 4.06, riskPremiumPct: 0.99, suppliedUsd: 68_064_574, utilizationPct: 90.3 },
  ],
}

describe("standing context", () => {
  // "Explain my positions" wrote "0.9983885425737578 ETH" and "0.1284383 tBTC" where the pages show 1.00 ETH and 0.13 tBTC.
  test("gives each token amount as the pages write it, never its raw digits", () => {
    const raw: SandboxSnapshot = {
      ...sandbox,
      wallet: [{ symbol: "tBTC", amount: 0.1284383, valueUsd: 12_000 }],
      lend: [{ ...deposit("ETH", 3_300, 1.32, 0.3), amount: 0.9983885425737578 }],
      umbrella: [{ symbol: "USDC", amount: 8_000.123456, valueUsd: 8_000.12 }, { symbol: "GHO", amount: 0.00123456, valueUsd: 0 }],
    }
    const standing = standingContext(raw) as Record<string, Array<{ amount: number }>>
    expect(standing.earn![0]!.amount).toBe(1)
    expect(standing.walletTokens![0]!.amount).toBe(0.13)
    expect(standing.umbrella!.map((row) => row.amount)).toEqual([8_000.12, 0.001235])
    // A debt's dollars and its token amount stay apart, as a Borrow row shows them.
    expect(standingInstructions("sepolia", standingContext(raw))).toMatch(/write them with \$, never with a token's name/)
  })

  // "My position APY" read "no Leverage position, so no position APY" beside Portfolio's Position APY of 6.37%.
  test("gives the Portfolio's Position APY, with or without a Leverage position", () => {
    const shot: SandboxSnapshot = { ...sandbox, loops: [], netApyPct: 6.374187987229203 }
    expect((standingContext(shot) as Record<string, any>).totals.positionApyPct).toBe(6.37)
    expect((sandboxPortfolio(shot) as Record<string, any>).positionApyPct).toBe(6.37)
    expect(standingInstructions("sepolia", standingContext(shot))).toMatch(/positionApyPct is the Portfolio's Position APY.*whether or not they hold a Leverage position/)
  })

  test("answers how much more they can borrow with Available to borrow, as Portfolio shows it", () => {
    const note = standingInstructions("sepolia", standingContext(sandbox))
    expect(note).toMatch(/How much more they can borrow is a Borrow row's availableUsd \(its Available to borrow/)
    expect(note).toMatch(/never the answer to how much more they can borrow/)
    expect((standingContext(sandbox) as Record<string, any>).totals.availableToBorrowUsd).toBe(40_000)
    expect((standingContext(sandbox) as Record<string, any>).borrow[0].availableUsd).toBe(20_000)
  })

  test("carries every product, whatever the route: Earn, Borrow, Loop, Umbrella, Rewards, prices, Earn markets", () => {
    assertSandboxSnapshotBounds(sandbox)
    const standing = standingContext(sandbox) as Record<string, any>
    expect(standing.earn).toHaveLength(9)
    expect(standing.earn.reduce((sum: number, row: { valueUsd: number }) => sum + row.valueUsd, 0)).toBeCloseTo(299_931, 2)
    expect(standing.earn[0]).toEqual({ symbol: "GHO", amount: 50_000, valueUsd: 50_000, apyPct: 4.06, riskPremiumPct: 0.99 })
    expect(standing.borrow[0]).toMatchObject({ healthFactor: 1.8, debts: [{ symbol: "USDC", usd: 75_000, borrowApyPct: 4.5, riskPremiumPct: 0.65 }] })
    expect(standing.loops[0]).toMatchObject({ leverage: 1.5, healthFactor: 2.1 })
    expect(standing.umbrella[0]).toMatchObject({ symbol: "GHO", apyPct: 6.61, state: "staked, in cooldown", claimableRewardsUsd: 11.4 })
    expect(standing.umbrella[0].cooldownEnds).toMatch(/2026|2027/)
    expect(standing.umbrellaReserves[0]).toEqual({ symbol: "GHO", apyPct: 6.61, cooldownDays: 20, unstakeWindowDays: 2 })
    expect(standing.rewards).toEqual({ redeemableAva: 1_707, totalEarnedAva: 1_707 })
    expect(standing.prices).toContainEqual({ symbol: "ETH", priceUsd: 3_300 })
    expect(standing.earnMarkets[0]).toEqual({ name: "rETH", apyPct: 1.51, riskPremiumPct: 0.24, depositedUsd: 1_900_000, availableUsd: 218_220, utilizationPct: 88.5 })
    expect(standing.totals).toMatchObject({ netValueUsd: 1_059_356.11, earnDepositedUsd: 299_931, lowestHealthFactor: 1.8 })
  })

  test("gives the wallet's quests as the Rewards page lists them, earned and open", () => {
    const withQuests = {
      ...sandbox,
      rewards: {
        availablePoints: 635,
        earnedPoints: 735,
        quests: [
          { title: "Make your first swap", reward: "125 AVA", done: true },
          { title: "Deposit $500", reward: "40 AVA", done: false },
        ],
      },
    }
    assertSandboxSnapshotBounds(withQuests)
    expect((standingContext(withQuests) as Record<string, any>).rewards).toEqual({
      redeemableAva: 635,
      totalEarnedAva: 735,
      questsEarned: ["Make your first swap"],
      questsOpen: ["Deposit $500 (40 AVA)"],
    })
  })

  // "I can't calculate unrealized P/L: no cost basis" beside a Portfolio showing Unrealized P/L and Total earnings.
  test("carries the Portfolio's P/L and Total earnings, and says to quote them", () => {
    const withPnl: SandboxSnapshot = { ...sandbox, pnl: { unrealizedPnlUsd: -1_618.123, totalEarningsUsd: 108.956, lps: [{ pair: "TRUMP / USDC", pnlUsd: -230.14 }] } }
    assertSandboxSnapshotBounds(withPnl)
    const standing = standingContext(withPnl) as Record<string, any>
    expect(standing.profitAndLoss).toEqual({ unrealizedPnlUsd: -1_618.12, totalEarningsUsd: 108.96, byUnpledgedLp: [{ pair: "TRUMP / USDC", pnlUsd: -230.14 }] })
    expect((standingContext(sandbox) as Record<string, any>).profitAndLoss).toBeUndefined()
    expect(standingInstructions("sandbox", standing)).toContain("profitAndLoss holds the Portfolio's Unrealized P/L")
  })

  test("never has an APR once the tab sends APYs; a deposit is its base APY with the premium beside it", () => {
    const text = JSON.stringify(standingContext(sandbox))
    expect(text).not.toMatch(/aprPct/)
    expect(earnRate({ apyPct: 5.05, baseApyPct: 4.06, riskPremiumPct: 0.99 })).toEqual({ apyPct: 4.06, riskPremiumPct: 0.99 })
    // A tab from before the split: the total as it is.
    expect(earnRate({ apyPct: 5.05 })).toEqual({ apyPct: 5.05 })
    expect(debtRate({ borrowApyPct: 4.5, riskPremiumPct: 0.65 }, { symbol: "USDC", usd: 1, aprPct: 5.02 })).toEqual({ borrowApyPct: 4.5, riskPremiumPct: 0.65 })
    expect(debtRate({}, { symbol: "USDC", usd: 1, aprPct: 5.02 })).toEqual({ aprPct: 5.02 })
    // The portfolio read and its compact copy carry the same base APY and premium (French "APR 5.15%" read the total).
    const portfolio = sandboxPortfolio(sandbox) as Record<string, any>
    const compact = JSON.stringify(compactPortfolioContext(portfolio))
    expect(compact).toContain('"apyPct":4.06')
    expect(compact).toContain('"riskPremiumPct":0.99')
    expect(compact).toContain('"borrowApyPct":4.5')
  })

  test("a snapshot still loading says so, with no figure", () => {
    const loading = standingContext({ ...sandbox, notReadYet: ["positions"] }) as Record<string, unknown>
    expect(loading.loading).toBe(true)
    expect(loading.earn).toBeUndefined()
  })

  test("names the network on every turn and never sends it to a web search", () => {
    const onSandbox = standingInstructions("sandbox", standingContext(sandbox))
    expect(onSandbox).toMatch(/on Sandbox/)
    expect(onSandbox).toMatch(/never search the web/)
    expect(onSandbox).toMatch(/never APR/)
    expect(onSandbox).toContain('"redeemableAva":1707')
    const onSepolia = standingInstructions("sepolia", null)
    expect(onSepolia).toMatch(/Ethereum Sepolia/)
    expect(onSepolia).toMatch(/No position snapshot/)
    for (const question of ["Which network am I on?", "Which network am I on right now?", "What chain is this?", "Am I on Sepolia?", "Is this the Sandbox?"]) {
      const route = routeAskAITurn(question)
      expect(route.tools, question).toEqual([])
      expect(route.tools, question).not.toContain("web_search")
    }
  })
})

describe("one data path in every language", () => {
  const borrowRate = {
    en: "What is the USDC borrow rate?",
    fr: "Quel est le taux d'emprunt USDC ?",
    de: "Wie hoch ist der Zinssatz für USDC?",
    es: "¿Cuál es la tasa de préstamo de USDC?",
    pt: "Qual é a taxa de empréstimo do USDC?",
  }

  test("a rate question in fr, de, es and pt reads the same markets as in English", () => {
    const english = routeAskAITurn(borrowRate.en)
    expect(english.tools).toContain("search_markets")
    for (const [language, question] of Object.entries(borrowRate)) {
      const route = routeAskAITurn(question)
      expect(route.tools, language).toContain("search_markets")
      expect(route.intent, language).toBe("market")
      expect(asksRates(question), language).toBe(true)
    }
  })

  test("the Earn markets in other languages read the markets too", () => {
    for (const question of ["Quels sont les marchés Earn ?", "¿Cuáles son los mercados de Earn?", "Welche Earn-Märkte gibt es?"])
      expect(routeAskAITurn(question).tools, question).toContain("search_markets")
  })

  test("every language gets the same standing figures: the block does not depend on the question", () => {
    const standing = standingContext(sandbox)
    const blocks = new Set(Object.values(borrowRate).map(() => standingInstructions("sandbox", standing)))
    expect(blocks.size).toBe(1)
  })
})

describe("standing context read for a turn", () => {
  test("a Sandbox turn reads its tab's whole snapshot and is told it is on Sandbox", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:standing-sandbox" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Analyze my positions and tell me how the health factor works, in detail please",
      clientRequestId: "standing-sandbox",
      sandboxSnapshot: sandbox,
    })
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    expect(claimed).toMatchObject({ network: "sandbox", sandbox: true })
    const standing = (await t.query(internal.askAITools.standingContextForTurn, { turnId: turn.turnId })) as Record<string, any>
    expect(standing.earn).toHaveLength(9)
    expect(standing.borrow[0].healthFactor).toBe(1.8)
    expect(standing.umbrella).toHaveLength(2)
  })

  test("a Sepolia chat with no positions is told it is on Ethereum Sepolia", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:standing-sepolia" })
    const thread = await owner.mutation(api.askAI.create, { network: "sepolia" })
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Which network am I on right now?",
      clientRequestId: "standing-sepolia",
    })
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    expect(claimed).toMatchObject({ network: "sepolia" })
    expect(await t.query(internal.askAITools.standingContextForTurn, { turnId: turn.turnId })).toBeNull()
  })
})
