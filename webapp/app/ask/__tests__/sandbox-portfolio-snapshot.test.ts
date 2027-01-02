import { describe, expect, it } from "vitest"
import { assertSandboxSnapshotBounds } from "@/convex/lib/askAI/sandboxSnapshot"
import { CLIENT_QUEST_POINTS } from "@/convex/lib/clientQuests"
import {
  buildSandboxSnapshot,
  positionsLoadingSnapshot,
  positionsStillLoading,
  QUESTS_CREDITED_ON_SIGHT,
  rewardsPageEarned,
  snapshotBeforeMarkets,
  snapshotBeforeStanding,
  snapshotForOlderBackend,
  snapshotWhenRead,
  walletLpRows,
  type SandboxSnapshotInput,
} from "../sandbox-portfolio-snapshot"

const FIGURES: SandboxSnapshotInput["figures"] = {
  netValueUsd: 12_500,
  netApyPct: 4.2,
  suppliedUsd: 7_300,
  suppliedApyPct: 3.9,
  borrowedUsd: 4_000,
  borrowedCaption: "GHO · 6.1% APY",
  lowestHealthFactor: 1.62,
  lowestHealthWhere: "Uniswap v3",
  availableToBorrowUsd: 1_500,
  spokeCount: 1,
}

function input(overrides: Partial<SandboxSnapshotInput> = {}): SandboxSnapshotInput {
  return {
    figures: FIGURES,
    walletUsd: 2_000,
    holdings: [
      { symbol: "USDC", balance: 2_000, valueUsd: 2_000 },
      { symbol: "DUST", balance: 1, valueUsd: 0 },
    ],
    supplies: [
      { symbol: "USDC", balance: 5_000, suppliedUsd: 5_000, apyPct: 5 },
      { symbol: "WETH", balance: 0, suppliedUsd: 0, apyPct: 2 },
    ],
    groups: [
      {
        spokeId: "spoke-1",
        venue: "Uniswap v3",
        hub: "hub",
        lowestHealthFactor: 1.62,
        collateralUsd: 8_000,
        borrowedUsd: 3_000,
        availableUsd: 1_500,
        accounts: [
          {
            accountId: "weth-usdc",
            supply: { pool: { name: "WETH / USDC" } },
            debts: [{ debtAssetSymbol: "GHO", borrowedUsd: 3_000, borrowApr: 6.1, pool: { name: "WETH / USDC" } }],
            healthFactor: 1.62,
            collateralUsd: 8_000,
            borrowedUsd: 3_000,
            availableUsd: 1_500,
          },
        ],
      },
    ] as unknown as SandboxSnapshotInput["groups"],
    loops: [
      {
        position: { collateralValueUsd: 4_000, debtValueUsd: 1_000, leverage: 1.33, healthFactor: null },
        market: { category: "stable", pairLabel: "USDC/USDT", debt: { symbol: "GHO" } },
      },
    ] as unknown as SandboxSnapshotInput["loops"],
    now: 1_765_000_000_000,
    ...overrides,
  }
}

describe("buildSandboxSnapshot", () => {
  it("carries the Portfolio's hero figures and its non-empty rows", () => {
    const snapshot = buildSandboxSnapshot(input())
    expect(snapshot).toMatchObject({
      asOf: 1_765_000_000_000,
      netValueUsd: 12_500,
      walletUsd: 2_000,
      suppliedUsd: 7_300,
      borrowedUsd: 4_000,
      availableToBorrowUsd: 1_500,
      lowestHealthFactor: 1.62,
      lowestHealthWhere: "Uniswap v3",
    })
    expect(snapshot.wallet).toEqual([{ symbol: "USDC", amount: 2_000, valueUsd: 2_000 }])
    expect(snapshot.lend).toEqual([{ symbol: "USDC", amount: 5_000, valueUsd: 5_000, apyPct: 5 }])
    expect(snapshot.borrow).toEqual([
      {
        venue: "Uniswap v3",
        marketId: "weth-usdc",
        pair: "WETH / USDC",
        collateralUsd: 8_000,
        debtUsd: 3_000,
        availableUsd: 1_500,
        healthFactor: 1.62,
        // The Borrow tab's APY of the debts' 6.1% APR, never the APR alone (French read "APR 5.15%").
        borrowApyPct: 6.29,
        debts: [{ symbol: "GHO", usd: 3_000, aprPct: 6.1, borrowApyPct: 6.29 }],
      },
    ])
    expect(snapshot.loops).toHaveLength(1)
    expect(snapshot.loops[0]).toMatchObject({ pair: "Stable Leverage · USDC/USDT", collateralUsd: 4_000, debtUsd: 1_000, debtSymbol: "GHO", leverage: 1.33 })
    // No debt, no health factor: left out, never sent as null or Infinity.
    expect(snapshot.loops[0]?.healthFactor).toBeUndefined()
  })

  it("sends each loop's loan with its base APY, premium and Spoke, and drops them for an older backend", () => {
    const loops = [
      {
        position: { collateralValueUsd: 4_000, debtValueUsd: 1_000, leverage: 1.33, healthFactor: null },
        market: { id: "l1", category: "stable", pairLabel: "USDC/USDT", debt: { symbol: "GHO", borrowApy: 0.0632, riskPremiumBps: 2_500 } },
      },
    ] as unknown as SandboxSnapshotInput["loops"]
    const snapshot = buildSandboxSnapshot(input({ loops }))
    const loop = snapshot.loops[0]!
    expect(loop.spoke).toBe("Uniswap v4 Leverage Stable")
    expect(loop.riskPremiumPct).toBeGreaterThan(0)
    expect(loop.borrowApyPct! + loop.riskPremiumPct!).toBeCloseTo(6.32, 6)
    for (const older of [snapshotBeforeStanding(snapshot), snapshotForOlderBackend(snapshot)])
      for (const key of ["spoke", "borrowApyPct", "riskPremiumPct"]) expect(older.loops[0]).not.toHaveProperty(key)
  })

  // A wallet's loops were named "Uniswap v4 Dynamic Stable" and "Dynamic Blue-chip" where the Leverage tab reads "Smart Leverage".
  it("names a wallet's loop as the Leverage tab does, never by its Spoke's chain name", () => {
    const loops = [
      {
        position: { collateralValueUsd: 4_000, debtValueUsd: 1_000, leverage: 1.33, healthFactor: 1.4 },
        market: { id: "l1", poolSlug: "gho-usdc-v4", category: "smart", pairLabel: "GHO / USDC", debt: { symbol: "GHO", borrowApy: 0.0545 } },
      },
    ] as unknown as SandboxSnapshotInput["loops"]
    const borrowState = { markets: { "gho-usdc-v4": { spokeName: "Uniswap v4 Loop Stable LPs", relations: { supportedBorrowAssetIds: [] } } }, assets: {} } as unknown as SandboxSnapshotInput["borrowState"]
    const snapshot = buildSandboxSnapshot(input({ loops, borrowState, source: "wallet" }))
    expect(snapshot.loops[0]).toMatchObject({ pair: "Smart Leverage · GHO / USDC" })
    expect(snapshot.loops[0]).not.toHaveProperty("spoke")
    expect(JSON.stringify(snapshot)).not.toMatch(/Dynamic|Loop Stable/)
  })

  it("writes a pair as the pages do, ETH as WETH", () => {
    const groups = structuredClone(input().groups) as unknown as Array<{ accounts: Array<{ supply: { pool: { name: string } } }> }>
    groups[0]!.accounts[0]!.supply.pool.name = "weETH / ETH"
    expect(buildSandboxSnapshot(input({ groups: groups as unknown as SandboxSnapshotInput["groups"] })).borrow[0]!.pair).toBe("weETH / WETH")
  })

  it("stays inside the server's bounds", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({ symbol: `T${index}`, balance: 1, valueUsd: 1 }))
    const snapshot = buildSandboxSnapshot(
      input({
        holdings: many,
        figures: { ...FIGURES, lowestHealthFactor: Number.POSITIVE_INFINITY, lowestHealthWhere: "x".repeat(200) },
      }),
    )
    expect(snapshot.wallet).toHaveLength(40)
    expect(snapshot.lowestHealthFactor).toBeUndefined()
    expect(snapshot.lowestHealthWhere).toHaveLength(80)
  })
})

describe("the wallet's unpledged LPs", () => {
  const state = {
    accounts: { "0xabc": { walletLpBalancesUsd6: { "sepolia-market-3-1": 1_979_715_000n, "sepolia-market-3-7": 2_500_000_000n, dust: 10n, gone: 5_000_000n }, walletBalanceUsd6: 0n, interestSettledUsd6: 0n, collateralPositions: [], debtPositions: [] } },
    assets: {},
    markets: {
      "sepolia-market-3-1": { display: { name: "USDC / USDT", venue: "Uniswap v4" }, spokeName: "Uniswap v4 Stable", riskConfig: { collateralFactorWad: 900_000_000_000_000_000n, liquidationThresholdWad: 900_000_000_000_000_000n } },
      "sepolia-market-3-7": { display: { name: "USDC / WETH", venue: "Uniswap v4" }, riskConfig: { collateralFactorWad: 775_000_000_000_000_000n, liquidationThresholdWad: 875_000_000_000_000_000n } },
      dust: { display: { name: "Dust", venue: "x" }, riskConfig: { collateralFactorWad: 0n } },
    },
  } as unknown as Parameters<typeof walletLpRows>[0]

  it("reads them from the Borrow session with what each could borrow at a health factor of 1.10", () => {
    const rows = walletLpRows(state, "0xabc")
    expect(rows.map((row) => [row.pair, row.venue, row.valueUsd])).toEqual([
      ["USDC / WETH", "Uniswap v4", 2_500],
      ["USDC / USDT", "Uniswap v4 Stable", 1_979.715],
    ])
    // Never above the Max LTV the page shows times the value (81% and 77%, rounded down).
    expect(rows[1]!.canBorrowUsd).toBeCloseTo(1_979.715 * 0.81, 5)
    expect(rows[0]!.canBorrowUsd).toBeCloseTo(2_500 * 0.77, 5)
    // Each market's Max LTV goes with it, as the Borrow page shows it (min of the factor and the threshold / 1.10, rounded down), so "my safest LP" can be read.
    expect(rows.map((row) => row.maxLtvPct)).toEqual([77, 81])
    expect(buildSandboxSnapshot(input({ walletLps: rows })).walletLps!.map((row) => row.maxLtvPct)).toEqual([77, 81])
    expect(buildSandboxSnapshot(input({ walletLps: rows })).walletLpTotals!.canBorrowUsd).toBeCloseTo(2_500 * 0.77 + 1_979.715 * 0.81, 5)
    expect(walletLpRows(state, null)).toEqual([])
    // Sent rounded as the pages show it: the server's cut of the raw value read a cent low in a reply.
    const sent = buildSandboxSnapshot(input({ walletLps: [{ ...rows[1]!, valueUsd: 10_316.2064 }] })).walletLps!
    expect(sent[0]!.valueUsd).toBe(10_316.21)
  })

  it("sends an empty list for none, nothing while they load, and drops the field for an older backend", () => {
    expect(buildSandboxSnapshot(input({ walletLps: [] })).walletLps).toEqual([])
    const loading = buildSandboxSnapshot(input({ notReadYet: ["wallet LPs"] }))
    expect("walletLps" in loading).toBe(false)
    expect(loading.notReadYet).toEqual(["wallet LPs"])
    const older = snapshotForOlderBackend(buildSandboxSnapshot(input({ walletLps: walletLpRows(state, "0xabc") })))
    expect("walletLps" in older).toBe(false)
    expect("marketId" in older.loops[0]!).toBe(false)
  })

  it("counts every LP past the rows it sends, and leaves the totals and markets out for an older backend", () => {
    const many = Array.from({ length: 43 }, (_, i) => ({ pair: "USDC / USDT", venue: "Uniswap v4", marketId: `m-${i}`, valueUsd: 100, canBorrowUsd: 50 }))
    const snapshot = buildSandboxSnapshot(input({ walletLps: many }))
    expect(snapshot.walletLps).toHaveLength(40)
    expect(snapshot.walletLpTotals).toEqual({ count: 43, valueUsd: 4_300, canBorrowUsd: 2_150 })
    const withMarkets = {
      ...snapshot,
      markets: [
        { kind: "borrow" as const, name: "WBTC", slug: "uni-v2:wbtc", borrowAprPct: 3.1 },
        { kind: "loop" as const, name: "ETH / USDT", slug: "eth-usdt--usdt", netApyPct: 83.1, targetLeverage: 2.55, borrowApyPct: 3.77 },
      ],
    }
    // A backend from before the Loop figures keeps every market row, in the shape its validator takes.
    const before = snapshotBeforeMarkets(withMarkets)
    expect(before.markets).toEqual([
      { kind: "borrow", name: "WBTC", slug: "uni-v2:wbtc", borrowAprPct: 3.1 },
      { kind: "loop", name: "ETH / USDT", slug: "eth-usdt--usdt", borrowAprPct: 3.77 },
    ])
    expect(before.walletLpTotals).toEqual(snapshot.walletLpTotals)
    const older = snapshotForOlderBackend(withMarkets)
    expect("markets" in older || "walletLpTotals" in older || "walletLps" in older).toBe(false)
  })
})

describe("a question sent before the positions have loaded", () => {
  const snapshot = buildSandboxSnapshot(input())
  // A French question about the asker's debt was sent at once, without the positions ("Je n'ai pas accès à
  // vos emprunts"); an English one sent 4 s after the page opened carried a part of them as the whole.
  it.each(["Quel taux je paie sur mes emprunts ?"])(
    "waits for them on every question, in any language: %s",
    async (prompt) => {
      let ready: typeof snapshot | null = null
      setTimeout(() => (ready = snapshot), 40)
      expect(prompt).toBeTruthy()
      expect(await snapshotWhenRead(() => ready, { expected: true, waitMs: 1_000, everyMs: 5 })).toBe(snapshot)
    },
  )
  it("sends at once when no positions are expected", async () => {
    expect(await snapshotWhenRead(() => null, { expected: false, waitMs: 1_000, everyMs: 5 })).toBeNull()
  })
  it("never sends a part of them as the whole: still loading after the wait, the snapshot says so and holds no figure", async () => {
    const loading = positionsLoadingSnapshot({ now: 1, source: "wallet", timeZone: "America/New_York" })
    expect(await snapshotWhenRead(() => loading, { expected: true, waitMs: 20, everyMs: 5 })).toBe(loading)
    expect(positionsStillLoading(loading)).toBe(true)
    expect(loading).toMatchObject({ notReadYet: ["positions"], source: "wallet", timeZone: "America/New_York", wallet: [], lend: [], borrow: [], loops: [] })
    expect(positionsStillLoading(snapshot)).toBe(false)
    expect(() => assertSandboxSnapshotBounds(loading)).not.toThrow()
  })
  it("names what is still loading, figures not yet settled and Activity included", async () => {
    const partial = buildSandboxSnapshot({ ...input(), notReadYet: ["net value", "activity"] })
    expect(partial.notReadYet).toEqual(["net value", "activity"])
    expect(await snapshotWhenRead(() => partial, { expected: true, waitMs: 20, everyMs: 5 })).toBe(partial)
  })
})

describe("each Borrow account says which tokens it lends", () => {
  const borrowState = {
    markets: { "weth-usdc": { relations: { supportedBorrowAssetIds: ["v3:gho", "v3:eth", "v3:gho-2"] } } },
    assets: { "v3:gho": { symbol: "GHO" }, "v3:eth": { symbol: "ETH" }, "v3:gho-2": { symbol: "GHO" } },
  } as unknown as SandboxSnapshotInput["borrowState"]

  it("lists the market's tokens once each, so a Borrow card opens only where the token is lent", () => {
    const snapshot = buildSandboxSnapshot(input({ borrowState }))
    expect(snapshot.borrow[0]).toMatchObject({ marketId: "weth-usdc", lends: ["GHO", "ETH"] })
    assertSandboxSnapshotBounds(snapshot)
  })

  // "I can't calculate unrealized P/L: no cost basis" while the Portfolio showed Unrealized P/L and Total earnings.
  it("carries the Portfolio's P/L figures, and leaves them out for a backend from before them", () => {
    const pnl = { unrealizedPnlUsd: -1_618.12, totalEarningsUsd: 108.96, lps: [{ pair: "TRUMP / USDC", pnlUsd: -230.14 }] }
    const snapshot = buildSandboxSnapshot(input({ pnl }))
    expect(snapshot.pnl).toEqual(pnl)
    assertSandboxSnapshotBounds(snapshot)
    expect(snapshotBeforeStanding(snapshot)).not.toHaveProperty("pnl")
    expect(buildSandboxSnapshot(input())).not.toHaveProperty("pnl")
  })

  // Ask AI said 1,707 AVA earned while the Rewards page showed 1,722: the page credits the invite link's 15 on sight.
  it("gives the Total earned the Rewards page shows, with the quests it credits on sight", () => {
    const invited = { earnedPoints: 1_707, completedQuests: new Set(["connect-wallet", "invite-first-wallet"]) }
    expect(rewardsPageEarned(invited, true)).toBe(1_722)
    // The page credits only with a wallet open.
    expect(rewardsPageEarned(invited, false)).toBe(1_707)
    expect(rewardsPageEarned({ ...invited, completedQuests: new Set([...invited.completedQuests, "share-referral-link"]) }, true)).toBe(1_707)
    expect(rewardsPageEarned({ earnedPoints: 100, completedQuests: new Set<string>() }, true)).toBe(125)
    expect(rewardsPageEarned({ earnedPoints: 100, completedQuests: new Set<string>() }, false)).toBe(100)
    for (const [quest, points] of Object.entries(QUESTS_CREDITED_ON_SIGHT)) expect(CLIENT_QUEST_POINTS[quest]).toBe(points)
  })
})
