// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { holdsLpVenues, lpVenuesNamedIn, tableRowNames, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

const modules = import.meta.glob("../../convex/**/*.*s")
function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

const SNAPSHOT: SandboxSnapshot = {
  asOf: 1_765_000_000_000,
  netValueUsd: 17_300,
  walletUsd: 2_000,
  suppliedUsd: 7_300,
  borrowedUsd: 4_000,
  availableToBorrowUsd: 1_500,
  netApyPct: 4.2,
  lowestHealthFactor: 1.62,
  lowestHealthWhere: "WETH / USDC",
  wallet: [{ symbol: "USDC", amount: 2_000, valueUsd: 2_000 }],
  lend: [
    { symbol: "USDC", amount: 5_000, valueUsd: 5_000, apyPct: 5 },
    { symbol: "WETH", amount: 1, valueUsd: 2_300, apyPct: 2 },
  ],
  borrow: [
    {
      venue: "Uniswap v3",
      pair: "WETH / USDC",
      collateralUsd: 8_000,
      debtUsd: 3_000,
      availableUsd: 1_500,
      healthFactor: 1.62,
      debts: [{ symbol: "GHO", usd: 3_000, aprPct: 6.1 }],
    },
  ],
  loops: [{ pair: "wstETH / WETH", collateralUsd: 4_000, debtUsd: 1_000, debtSymbol: "WETH", leverage: 1.33 }],
}

const savedSnapshot = (t: ReturnType<typeof setup>, turnId: Id<"askAITurns">) =>
  t.run((ctx) => ctx.db.query("askAITurnSnapshots").withIndex("by_turn", (q) => q.eq("turnId", turnId)).unique())

/** A running turn this test owns, so no scheduled work moves it between the insert and the read. */
async function runningTurn(t: ReturnType<typeof setup>, sandboxSnapshot?: SandboxSnapshot) {
  return t.run((ctx) =>
    ctx.db.insert("askAITurns", {
      threadId: "thread-sandbox",
      ownerSubject: "ask-guest:sandbox",
      clientRequestId: `sandbox-${sandboxSnapshot ? "with" : "without"}`,
      promptMessageId: `sandbox-message-${sandboxSnapshot ? "with" : "without"}`,
      prompt: "What's in my portfolio?",
      ...(sandboxSnapshot ? { sandboxSnapshot } : {}),
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  )
}

describe("Ask AI reads Sandbox positions from the turn's snapshot", () => {
  it("stores the tab's snapshot on the turn a guest enqueues", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:sandbox-enqueue" })
    const thread = await guest.mutation(api.askAI.create, {})
    const turn = await guest.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "How is my Sandbox portfolio doing?",
      clientRequestId: "sandbox-enqueue",
      sandboxSnapshot: SNAPSHOT,
    })
    expect(await savedSnapshot(t, turn.turnId)).toMatchObject({ sandboxSnapshot: SNAPSHOT })
    // The turn itself stays small: queues, searches and counts read many of them.
    expect(await t.run((ctx) => ctx.db.get(turn.turnId))).not.toHaveProperty("sandboxSnapshot")
  })

  it("refuses a snapshot past its bounds", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:sandbox-bounds" })
    const thread = await guest.mutation(api.askAI.create, {})
    const enqueue = (sandboxSnapshot: SandboxSnapshot, clientRequestId: string) =>
      guest.mutation(api.askAI.enqueueTurn, {
        threadId: thread.threadId,
        prompt: "My portfolio",
        clientRequestId,
        sandboxSnapshot,
      })
    const row = { symbol: "USDC", amount: 1, valueUsd: 1 }
    await expect(enqueue({ ...SNAPSHOT, wallet: Array.from({ length: 41 }, () => row) }, "rows")).rejects.toThrow(
      /too many rows/,
    )
    await expect(enqueue({ ...SNAPSHOT, lowestHealthWhere: "x".repeat(81) }, "text")).rejects.toThrow(/too long/)
    await expect(enqueue({ ...SNAPSHOT, netValueUsd: Number.POSITIVE_INFINITY }, "finite")).rejects.toThrow(
      /finite/,
    )
  })

  it("answers the portfolio, capacity, risk and projection tools as simulated Sandbox figures", async () => {
    const t = setup()
    const turnId = await runningTurn(t, SNAPSHOT)

    const portfolio = await t.query(internal.askAITools.portfolioForTurn, { turnId })
    expect(portfolio).toMatchObject({
      simulated: true,
      dataSource: "sandbox",
      // Borrow is the pledged LP less its debt; the loop's equity is Loop's own part.
      totals: {
        lendNetValueUsd: 7_300,
        liquidNetValueUsd: 2_000,
        borrowCollateralUsd: 8_000,
        borrowDebtUsd: 3_000,
        borrowNetValueUsd: 5_000,
        loopNetValueUsd: 3_000,
        netValueUsd: 17_300,
      },
    })
    expect(portfolio.walletRequired).toBeUndefined()
    expect(portfolio.borrow).toEqual([
      expect.objectContaining({ symbol: "WETH / USDC", valueUsd: 8_000, state: "collateral" }),
      expect.objectContaining({ symbol: "GHO", valueUsd: 3_000, state: "debt" }),
    ])

    // Every loan, as the panel shows it (S6): the Borrow account and the loop outside it.
    expect(await t.query(internal.askAITools.borrowCapacityForTurn, { turnId })).toMatchObject({
      simulated: true,
      capacity: {
        availableBorrowCapacityUsd: 1_500,
        healthFactor: 1.62,
        totalBorrowedUsd: 4_000,
        borrowCapacityUsd: 5_500,
        collateralValueUsd: 12_000,
        // Named apart: Borrow's pledged LP and debt, and the loop's equity.
        borrowCollateralUsd: 8_000,
        borrowDebtUsd: 3_000,
        loopEquityUsd: 3_000,
        currentLtv: 4_000 / 12_000,
      },
    })
    expect(await t.query(internal.askAITools.positionRiskForTurn, { turnId })).toMatchObject({
      simulated: true,
      engine: { borrow: { healthFactor: 1.62, totalBorrowedUsd: 4_000 } },
      loops: [{ pair: "wstETH / WETH", debtSymbol: "WETH" }],
    })
    // 5,000 at 5% and 2,300 at 2% over 365 days.
    expect(
      await t.query(internal.askAITools.engineSnapshotForTurn, { turnId, lendProjectionDays: 365 }),
    ).toMatchObject({ simulated: true, summary: { lendPrincipalUsd: 7_300, lendProjectedYieldUsd: 296 } })
    expect(
      await t.query(internal.askAITools.simulateBorrowForTurn, {
        turnId,
        positionId: "any",
        additionalBorrowAmount: 100,
        borrowAsset: "GHO",
      }),
    ).toMatchObject({ simulated: true, simulation: { current: { healthFactor: 1.62 }, projected: { healthFactor: 1.57, debtUsd: 3_100 } } })
  })

  it("answers the activity tool with the tab's Sandbox Activity rows", async () => {
    const t = setup()
    const row = { at: "2026-12-14T09:00:00.000Z", product: "borrow", kind: "repay", status: "confirmed", label: "Repay GHO", detail: "Uniswap v3", amountUsd: 50 }
    const turnId = await runningTurn(t, { ...SNAPSHOT, activity: [row, { ...row, kind: "borrow", label: "Borrow GHO" }] })
    const activity = await t.query(internal.askAITools.activityForTurn, { turnId, limit: 1 })
    // Without the asker's time zone the time names UTC; never a bare ISO stamp the model converts itself.
    expect(activity).toMatchObject({ simulated: true, dataSource: "sandbox", rows: [{ ...row, at: "Dec 14, 2026, 9:00 AM UTC" }] })
  })

  // An Activity time read "6:27 AM UTC" where the app showed 1:27 AM.
  it("gives Activity times in the asker's own time zone, as the app shows them", async () => {
    const t = setup()
    const row = { at: "2026-12-23T06:27:00.000Z", product: "lend", kind: "deposit", status: "confirmed", label: "Deposit GHO", detail: "Earn", amountUsd: 1_234 }
    const turnId = await runningTurn(t, { ...SNAPSHOT, timeZone: "America/New_York", activity: [row] })
    const activity = await t.query(internal.askAITools.activityForTurn, { turnId, limit: 1 })
    expect(activity).toMatchObject({ rows: [{ label: "Deposit GHO", at: "Dec 23, 2026, 1:27 AM" }] })
    expect(JSON.stringify(activity)).not.toContain("UTC")
  })

  // 4 s after the page opened, "$55,777.62 deposited" while Portfolio read $301,234.00.
  it("answers every wallet read with 'still loading' and no figure while the tab's positions load", async () => {
    const t = setup()
    const loading = { ...SNAPSHOT, notReadYet: ["positions"], netValueUsd: 0, suppliedUsd: 0, wallet: [], lend: [], borrow: [], loops: [] }
    const turnId = await runningTurn(t, loading)
    for (const read of [internal.askAITools.portfolioForTurn, internal.askAITools.borrowCapacityForTurn, internal.askAITools.positionRiskForTurn, internal.askAITools.engineSnapshotForTurn]) {
      const answer = (await t.query(read, { turnId })) as Record<string, unknown>
      expect(answer).toMatchObject({ loading: true, message: expect.stringContaining("still loading") })
      expect(answer).not.toHaveProperty("totals")
      expect(answer).not.toHaveProperty("lend")
    }
    expect(await t.query(internal.askAITools.activityForTurn, { turnId, limit: 5 })).toMatchObject({ loading: true, rows: [] })
    expect(await t.query(internal.askAITools.actionTargetsForTurn, { turnId })).toMatchObject({ snapshot: null, loading: true })
    // Figures not settled yet count as loading too; Activity alone loading leaves the positions answered.
    const unsettled = await runningTurn(t, { ...SNAPSHOT, notReadYet: ["net value"] })
    expect(await t.query(internal.askAITools.portfolioForTurn, { turnId: unsettled })).toMatchObject({ loading: true })
    const activityLoading = await runningTurn(t, { ...SNAPSHOT, notReadYet: ["activity"] })
    expect(await t.query(internal.askAITools.portfolioForTurn, { turnId: activityLoading })).not.toHaveProperty("loading")
    expect(await t.query(internal.askAITools.activityForTurn, { turnId: activityLoading, limit: 5 })).toMatchObject({ loading: true })
  })

  it("reads a signed-in wallet's indexer Activity on Sepolia (no snapshot)", async () => {
    const t = setup()
    const wallet = "0x00000000000000000000000000000000000000aa"
    const hash = `0x${"ab".repeat(32)}` as const
    const turnId = await t.run(async (ctx) => {
      for (const [i, kind] of (["borrow", "repay"] as const).entries())
        await ctx.db.insert("walletActivity", {
          wallet, chainId: 11155111, key: `sepolia-${kind}`, txHash: hash, at: 1_765_000_000_000 + i, kind,
          amountLabel: "$50.00", walletLabel: "0x0000…00aa", txHashShort: "0xabab…abab",
        })
      return ctx.db.insert("askAITurns", {
        threadId: "thread-sepolia", ownerSubject: `wallet:${wallet}`, wallet, clientRequestId: "sepolia",
        promptMessageId: "sepolia-message", prompt: "What did I do recently?", status: "running",
        createdAt: Date.now(), updatedAt: Date.now(),
      })
    })
    const activity = await t.query(internal.askAITools.activityForTurn, { turnId })
    expect(activity).toMatchObject({ dataSource: "onchain" })
    expect((activity as { rows: Array<{ id: string }> }).rows.map((row) => row.id)).toEqual(["sepolia-repay", "sepolia-borrow"])
  })

  // "Repaid 310.00 USDC" came twice: the Spoke's copy of the action, stored before it was left out, and a Leverage close's repay step.
  it("lists each action once, as Portfolio › Activity does", async () => {
    const t = setup()
    const wallet = "0x00000000000000000000000000000000000000bb"
    const [repay, close] = [`0x${"cd".repeat(32)}`, `0x${"ef".repeat(32)}`]
    const turnId = await t.run(async (ctx) => {
      const row = (key: string, txHash: string, kind: string, scope: "pool" | "asset", at: number) =>
        ctx.db.insert("walletActivity", {
          wallet, chainId: 11155111, key, txHash, at, kind, page: { scope, slug: "m" },
          amountLabel: "$310.00", walletLabel: "0x0000…00bb", txHashShort: "0xcdcd…cdcd",
        })
      await row("repay-market", repay, "repay", "pool", 2)
      await row("repay-spoke", repay, "repay", "asset", 2)
      await row("close", close, "close", "pool", 1)
      await row("close-repay", close, "repay", "asset", 1)
      return ctx.db.insert("askAITurns", {
        threadId: "thread-once", ownerSubject: `wallet:${wallet}`, wallet, clientRequestId: "once",
        promptMessageId: "once-message", prompt: "My last activity?", status: "running",
        createdAt: Date.now(), updatedAt: Date.now(),
      })
    })
    const activity = (await t.query(internal.askAITools.activityForTurn, { turnId })) as { rows: Array<{ id: string }> }
    expect(activity.rows.map((row) => row.id)).toEqual(["repay-market", "close"])
  })

  // "Repaid 310.00 USDC, borrowed 110.00 USDC, withdrew 50.00 GHO" beside Activity's 309.97, 109.99 and 50.01.
  it("gives each indexed row the amounts Portfolio › Activity shows, not the raw token label", async () => {
    const t = setup()
    const wallet = "0x109e00000000000000000000000000000000de1"
    const rows = [
      { kind: "repay", amountUsd: 309.9712, tokenAmountLabel: "310 USDC", tokenSymbol: "USDC" },
      { kind: "borrow", amountUsd: 109.9934, tokenAmountLabel: "110 USDC", tokenSymbol: "USDC" },
      { kind: "withdraw", amountUsd: 50.0061, tokenAmountLabel: "50 GHO", tokenSymbol: "GHO" },
      // An older row carries its token amount and no value.
      { kind: "supply", tokenAmountLabel: "0.123456 WETH", tokenSymbol: "WETH" },
    ] as const
    const turnId = await t.run(async (ctx) => {
      for (const [i, row] of rows.entries())
        await ctx.db.insert("walletActivity", {
          wallet, chainId: 11155111, key: `row-${i}`, txHash: `0x${"ab".repeat(32)}`, at: 1_765_000_000_000 - i, ...row,
          amountLabel: "amountUsd" in row ? `$${row.amountUsd.toFixed(2)}` : "—", walletLabel: "0x109e…0de1", txHashShort: "0xabab…abab",
        })
      const turn = await ctx.db.insert("askAITurns", {
        threadId: "thread-amounts", ownerSubject: `wallet:${wallet}`, wallet, clientRequestId: "amounts",
        promptMessageId: "amounts-message", prompt: "What were my last 3 transactions?", status: "running",
        createdAt: Date.now(), updatedAt: Date.now(),
      })
      // A Sepolia tab that has not read Activity itself sends none, with the app's prices.
      const shot: SandboxSnapshot = { ...SNAPSHOT, source: "wallet", activity: [], prices: [{ symbol: "USDC", priceUsd: 1 }, { symbol: "GHO", priceUsd: 1 }, { symbol: "ETH", priceUsd: 3_000 }] }
      await ctx.db.insert("askAITurnSnapshots", { turnId: turn, sandboxSnapshot: shot })
      return turn
    })
    const activity = (await t.query(internal.askAITools.activityForTurn, { turnId })) as { rows: Array<Record<string, unknown>>; amountsNote?: string }
    expect(activity.rows.map((row) => [row.kind, row.amount, row.amountUsd])).toEqual([
      ["repay", "309.97 USDC", 309.97],
      ["borrow", "109.99 USDC", 109.99],
      ["withdraw", "50.01 GHO", 50.01],
      ["supply", "0.12 WETH", 370.37],
    ])
    for (const row of activity.rows) {
      expect(row).not.toHaveProperty("tokenAmountLabel")
      expect(row).not.toHaveProperty("amountLabel")
    }
    expect(activity.amountsNote).toMatch(/as written/)
  })

  it("gives the tab's own Activity rows their token amount as Activity shows it", async () => {
    const t = setup()
    const row = { at: "2026-12-30T09:00:00.000Z", product: "borrow", kind: "borrow", status: "confirmed", label: "USDC", detail: "via USDC / USDT", amountUsd: -109.9934 }
    const turnId = await runningTurn(t, { ...SNAPSHOT, prices: [{ symbol: "USDC", priceUsd: 1 }], activity: [row] })
    expect(await t.query(internal.askAITools.activityForTurn, { turnId })).toMatchObject({ rows: [{ label: "USDC", amount: "109.99 USDC", amountUsd: 109.99 }] })
  })

  it("links the wallet's explorer page, and a hash's own, when they ask about one transaction", async () => {
    const t = setup()
    const wallet = "0x00000000000000000000000000000000000000bb"
    const outside = `0x${"cd".repeat(32)}`
    const turnId = await t.run(async (ctx) => {
      await ctx.db.insert("deployments", { chainId: 11155111, chainSlug: "sepolia", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "https://sepolia.etherscan.io", nativeUsdFeed: wallet, release: "test" })
      return ctx.db.insert("askAITurns", {
        threadId: "thread-outside", ownerSubject: `wallet:${wallet}`, wallet, clientRequestId: "outside",
        promptMessageId: "outside-message", prompt: `what did ${outside} do?`, status: "running",
        createdAt: Date.now(), updatedAt: Date.now(),
      })
    })
    expect(await t.query(internal.askAITools.activityForTurn, { turnId, oneTransaction: { hash: outside } })).toMatchObject({
      explorer: { walletPage: `https://sepolia.etherscan.io/address/${wallet}`, txPage: `https://sepolia.etherscan.io/tx/${outside}` },
    })
    const plain = await t.query(internal.askAITools.activityForTurn, { turnId })
    expect("explorer" in plain).toBe(false)
  })

  it("keeps answering 'not available yet' for a turn without a snapshot", async () => {
    const t = setup()
    const turnId = await runningTurn(t)
    expect(await t.query(internal.askAITools.portfolioForTurn, { turnId })).toEqual({
      walletRequired: true,
      message: expect.any(String),
    })
  })
})

// A Sepolia tab sends its pages' own market rows, so "what does it cost to borrow USDC" quotes the
// Borrow list's APY and premium range, never the backend's bare APR.
describe("Ask AI answers a chain market question from the tab's page rows", () => {
  const PAGE_MARKETS = [
    { kind: "borrow" as const, name: "USDC", slug: "s:usdc", spoke: "Sepolia Spoke", borrowApyPct: 5.45, riskPremiumMinPct: 0.55, riskPremiumMaxPct: 1.2 },
    { kind: "earn" as const, name: "USDC", slug: "usdc", supplyApyPct: 2.84, riskPremiumPct: 0.5 },
  ]

  it("stores the rows on the turn and the market search answers from them", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:page-markets" })
    const thread = await guest.mutation(api.askAI.create, {})
    const turn = await guest.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "What does it cost to borrow USDC?",
      clientRequestId: "page-markets",
      pageMarkets: PAGE_MARKETS,
    })
    expect(await savedSnapshot(t, turn.turnId)).toMatchObject({ pageMarkets: PAGE_MARKETS })
    await t.run((ctx) => ctx.db.patch(turn.turnId, { status: "running" }))
    const answer = await t.query(internal.askAITools.searchMarketsForTurn, { turnId: turn.turnId, query: "What does it cost to borrow USDC?" })
    expect(answer).toMatchObject({ pageRows: true, dataSource: "onchain" })
    expect((answer as { simulated?: unknown }).simulated).toBeUndefined()
    expect((answer as { markets: unknown[] }).markets[0]).toMatchObject({ borrowApyPct: 5.45, riskPremiumMinPct: 0.55, riskPremiumMaxPct: 1.2 })
  })

  it("saves an LP's venue rows, each with the LP pledged and what its asset has left to lend", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:page-venues" })
    const thread = await guest.mutation(api.askAI.create, {})
    const venue = { kind: "borrow" as const, slug: "uni-v3-stable:usdc", spoke: "Uniswap v3 Stable", collateral: "USDC / USDT", maxLtvPct: 82, liquidationThresholdPct: 90.5 }
    const turn = await guest.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "How is the USDC / USDT pool doing?",
      clientRequestId: "page-venues",
      pageMarkets: [
        { ...venue, name: "USDC", pledgedUsd: 63_766_890.004, availableUsd: 1_991_149 },
        { ...venue, name: "GHO", slug: "uni-v3-stable:gho", pledgedUsd: 63_766_890.004 },
        ...PAGE_MARKETS,
      ],
    })
    await t.run((ctx) => ctx.db.patch(turn.turnId, { status: "running" }))
    // Only the LP rows, to the cent; a figure a row lacks is left out, never zero.
    expect(await t.query(internal.askAITools.lpVenuesForTurn, { turnId: turn.turnId })).toEqual([
      { collateral: "USDC / USDT", venueLabel: "Uniswap v3 Stable · USDC / USDT", name: "USDC", pledgedUsd: 63_766_890, availableUsd: 1_991_149 },
      { collateral: "USDC / USDT", venueLabel: "Uniswap v3 Stable · USDC / USDT", name: "GHO", pledgedUsd: 63_766_890 },
    ])
    // A read that already holds the LP's rows is saved as it is, with no second copy.
    expect(holdsLpVenues({ markets: [{ name: "USDC", collateral: "USDC / USDT" }] })).toBe(true)
    expect([holdsLpVenues({ markets: [{ name: "USDC" }] }), holdsLpVenues({ markets: "none" }), holdsLpVenues(null)]).toEqual([false, false, false])
  })

  it("keeps only the venue rows a reply's own tables name, and none for a reply with no table", () => {
    const venue = (spoke: string, name: string) => ({ collateral: "USDC / USDT", venueLabel: `${spoke} · USDC / USDT`, name, pledgedUsd: 1, availableUsd: 2 })
    const rows = [venue("Uniswap v3 Stable", "USDC"), venue("Uniswap v3 Stable", "GHO"), venue("Curve Stable", "USDC"), venue("Aerodrome Basic Stable", "USDC")]
    const table = [
      "Your LP can be pledged at two venues:",
      "",
      "| USDC / USDT venue | Max LTV | Liquidation at |",
      "| --- | ---: | ---: |",
      "| [**Uniswap v3 Stable**](/borrow/uni) | 82.00% | 90.50% |",
      "| Curve Stable · USDC / USDT | 80.00% | 88.00% |",
    ].join("\n")
    expect(lpVenuesNamedIn(rows, table)).toEqual(rows.slice(0, 3))
    expect(lpVenuesNamedIn(rows, table.replace(/\n/g, "\r\n"))).toEqual(rows.slice(0, 3))
    // Most answers write no venue table: nothing is saved with them.
    expect(lpVenuesNamedIn(rows, "Your health factor is 2.10: you are safe.")).toEqual([])
    expect(lpVenuesNamedIn(rows, "| Asset | APY |\n| --- | --- |\n| USDC | 4.10% |")).toEqual([])
    // A table header alone names no venue.
    expect(tableRowNames("| Uniswap v3 Stable | 82% |\n| --- | --- |")).toEqual([])
  })

  it("refuses page rows past their bounds", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:page-markets-bounds" })
    const thread = await guest.mutation(api.askAI.create, {})
    await expect(
      guest.mutation(api.askAI.enqueueTurn, {
        threadId: thread.threadId,
        prompt: "USDC rates",
        clientRequestId: "page-markets-bounds",
        pageMarkets: Array.from({ length: 41 }, () => PAGE_MARKETS[0]!),
      }),
    ).rejects.toThrow(/too many rows/)
  })
})
