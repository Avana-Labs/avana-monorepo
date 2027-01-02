import { describe, expect, it } from "vitest"
import { sandboxPortfolio, standingContext } from "@/convex/lib/askAI/sandboxSnapshot"
import type { LendPageData } from "@/app/lib/data/providers/lend/types"
import { depositApyFigures, earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { withOwnDeposits } from "@/app/lib/lend-system/own-deposits"
import { marketBorrowApyFigures } from "@/app/lib/borrow-market-rows"
import { earnMarketRows, withEarnPageTotals } from "../sandbox-market-rows"
import {
  buildSandboxSnapshot,
  sandboxUmbrellaFigures,
  snapshotBeforeStanding,
  snapshotPrices,
  type SandboxSnapshotInput,
} from "../sandbox-portfolio-snapshot"

// The rETH Earn market as the server serves /earn (the captured list, before the visitor's own deposits).
const PRICE = 1_809.63
const CAPTURED = { scope: "lend", slug: "reth", symbol: "rETH", suppliedUsd: 1_826_769, availableUsd: 170_072, borrowedUsd: 1_656_697, utilizationPct: 90.69, supplyApyPct: 1.75, riskPremiumApyPct: 0.24 }
const OWN_TOKENS = 40

describe("Ask AI's Earn market figures are the Earn page's", () => {
  it("adds the visitor's own deposits as /earn does (rETH $1.83M / 90.69% beside the page's figures)", () => {
    const pageRow = {
      marketId: "reth",
      symbol: "rETH",
      totalDepositsTokens: CAPTURED.suppliedUsd / PRICE,
      totalDepositsValue: CAPTURED.suppliedUsd,
      unitPriceUsd: PRICE,
      availableLiquidityValue: CAPTURED.availableUsd,
      utilizationValue: CAPTURED.utilizationPct / 100,
    }
    const page = withOwnDeposits({ markets: [], assetGroups: [{ rows: [pageRow] }] } as unknown as LendPageData, [{ marketId: "reth", amount: OWN_TOKENS }])
    const shown = page.assetGroups[0]!.rows[0] as unknown as typeof pageRow & { availableLiquidityValue: number }

    // The tab's own ledger has moved (its deltas are at deposit-time prices): Ask AI reads the page's totals anyway.
    const tab = [{ ...CAPTURED, suppliedUsd: 1_830_000, utilizationPct: 90.5 }]
    const rows = withEarnPageTotals(tab, [CAPTURED], [{ symbol: "rETH", valueUsd: OWN_TOKENS * PRICE }])
    const [earn] = earnMarketRows(rows)
    expect(earn!.suppliedUsd).toBeCloseTo(shown.totalDepositsValue, 6)
    expect(earn!.availableUsd).toBeCloseTo(shown.availableLiquidityValue, 6)
    expect(earn!.utilizationPct).toBeCloseTo(shown.utilizationValue * 100, 6)
    // The list's rates: the base APY and the green "+X%".
    expect(earn).toMatchObject({ kind: "earn", name: "rETH", supplyApyPct: 1.51, riskPremiumPct: 0.24 })
  })

  it("leaves a market without the visitor's deposit at the server's totals", () => {
    const [earn] = earnMarketRows(withEarnPageTotals([{ ...CAPTURED, suppliedUsd: 1 }], [CAPTURED], []))
    expect(earn).toMatchObject({ suppliedUsd: CAPTURED.suppliedUsd, utilizationPct: CAPTURED.utilizationPct })
  })
})

const FIGURES: SandboxSnapshotInput["figures"] = {
  netValueUsd: 12_500,
  netApyPct: 4.2,
  suppliedUsd: 5_000,
  suppliedApyPct: 5.05,
  borrowedUsd: 3_000,
  borrowedCaption: "GHO",
  lowestHealthFactor: 1.62,
  lowestHealthWhere: "Uniswap v3",
  availableToBorrowUsd: 1_500,
  spokeCount: 1,
}

function input(overrides: Partial<SandboxSnapshotInput> = {}): SandboxSnapshotInput {
  const gho = depositApyFigures({ supplyApy: 0.0505, riskPremiumApy: 0.0099 }, 5.05)
  return {
    figures: FIGURES,
    walletUsd: 0,
    holdings: [],
    supplies: [{ symbol: "GHO", balance: 5_000, suppliedUsd: 5_000, apyPct: 5.05, baseApyPct: gho.baseApyPct, premiumApyPct: gho.premiumApyPct }],
    groups: [
      {
        spokeId: "spoke-1",
        venue: "Uniswap v3",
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
    loops: [],
    borrowState: { markets: { "weth-usdc": { listPremiumBps: 1_500, relations: { supportedBorrowAssetIds: [] } } }, assets: {} } as unknown as SandboxSnapshotInput["borrowState"],
    now: 1_765_000_000_000,
    ...overrides,
  }
}

describe("one rate source: Ask AI's rates are the Portfolio's", () => {
  it("a deposit is its base APY with the premium, as Earn and Portfolio show it (GHO 4.06% +0.99%)", () => {
    const snapshot = buildSandboxSnapshot(input())
    const page = earnMarketApyFigures({ supplyApy: 0.0505, riskPremiumApy: 0.0099 })
    expect(page).toMatchObject({ baseApyPct: 4.06, premiumApyPct: 0.99 })
    const lend = (sandboxPortfolio(snapshot) as { lend: Array<Record<string, unknown>> }).lend[0]
    expect(lend).toMatchObject({ apyPct: page.baseApyPct, riskPremiumPct: page.premiumApyPct })
    const standing = standingContext(snapshot) as { earn: Array<Record<string, unknown>> }
    expect(standing.earn[0]).toMatchObject({ apyPct: page.baseApyPct, riskPremiumPct: page.premiumApyPct })
  })

  it("a debt is the Borrow tab's APY with its premium, never an APR", () => {
    const snapshot = buildSandboxSnapshot(input())
    const tab = marketBorrowApyFigures(6.1, 1_500)
    expect(snapshot.borrow[0]).toMatchObject({ borrowApyPct: tab.baseApyPct, riskPremiumPct: tab.premiumApyPct })
    expect(snapshot.borrow[0]!.debts[0]).toMatchObject({ aprPct: 6.1, borrowApyPct: tab.baseApyPct, riskPremiumPct: tab.premiumApyPct })
    const standing = JSON.stringify(standingContext(snapshot))
    expect(standing).not.toContain("aprPct")
    expect(standing).toContain(`"borrowApyPct":${tab.baseApyPct}`)
  })

  it("a backend from before the split still gets every position, without the new fields", () => {
    const snapshot = buildSandboxSnapshot(
      input({ umbrellaReserves: [{ symbol: "GHO", apyPct: 6.61, cooldownDays: 20, unstakeWindowDays: 2 }], rewards: { availablePoints: 1_707, earnedPoints: 1_707 } }),
    )
    const older = snapshotBeforeStanding(snapshot)
    expect(older.lend).toEqual([{ symbol: "GHO", amount: 5_000, valueUsd: 5_000, apyPct: 5.05 }])
    expect(older.borrow[0]).not.toHaveProperty("borrowApyPct")
    expect(older.borrow[0]!.debts[0]).toEqual({ symbol: "GHO", usd: 3_000, aprPct: 6.1 })
    expect(older).not.toHaveProperty("rewards")
    expect(older).not.toHaveProperty("umbrellaReserves")
  })
})

describe("Umbrella, Rewards and prices go with every question", () => {
  it("reads each Umbrella reserve as the Umbrella page does: APY, 20d cooldown, 2d window, claimable rewards", () => {
    const session = {
      markets: { gho: { symbol: "GHO", apy: 6.4, priceUsd: 1, totalStakedUsd: 1_000_000, targetCoverageUsd: 1, deficitOffsetUsd: 0, currentDeficitUsd: 0 } },
      positions: { gho: { amount: 5_000, pendingRewardsUsd: 11.4, tranches: [] } },
    }
    const figures = sandboxUmbrellaFigures(session)
    expect(figures.reserves).toEqual([{ symbol: "GHO", apyPct: 6.61, cooldownDays: 20, unstakeWindowDays: 2 }])
    expect(figures.byStakeId.get("umbrella-stake:gho")).toEqual({ apyPct: 6.61, rewardsUsd: 11.4 })
    expect(sandboxUmbrellaFigures(undefined).reserves).toEqual([])
  })

  it("sends Rewards points and the prices liquidation math needs", () => {
    const snapshot = buildSandboxSnapshot(
      input({
        rewards: { availablePoints: 1_707, earnedPoints: 1_707 },
        prices: snapshotPrices((symbol) => ({ ETH: 3_300, BTC: 98_000, GHO: 1, WETH: 3_300, USDC: 1 })[symbol], ["WETH / USDC", "GHO", "Uniswap v4 Loop"]),
      }),
    )
    expect(snapshot.rewards).toEqual({ availablePoints: 1_707, earnedPoints: 1_707 })
    const withQuests = buildSandboxSnapshot(
      input({ rewards: { availablePoints: 635, earnedPoints: 735, quests: [{ title: "Make your first swap", reward: "125 AVA", done: true }] } }),
    )
    expect(withQuests.rewards?.quests).toEqual([{ title: "Make your first swap", reward: "125 AVA", done: true }])
    expect(snapshot.prices).toEqual([
      { symbol: "ETH", priceUsd: 3_300 },
      { symbol: "BTC", priceUsd: 98_000 },
      { symbol: "WETH", priceUsd: 3_300 },
      { symbol: "USDC", priceUsd: 1 },
      { symbol: "GHO", priceUsd: 1 },
    ])
  })
})
