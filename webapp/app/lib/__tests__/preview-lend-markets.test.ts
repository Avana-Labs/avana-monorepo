import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { emptyLendSystemState, mergeConvexLendSnapshots } from "@/app/lib/lend-system/market-hydration"
import { buildLendPageData } from "@/app/lib/lend-system/read-model"
import { fixtureUtilizationPct, withoutFixtureStats } from "@/app/lib/market-fixtures"

const snap = (symbol: string, supplyApyPct: number, utilizationPct: number, chainId = 11155111) => ({
  slug: symbol.toLowerCase(),
  symbol,
  name: symbol,
  scope: "lend",
  chainId,
  assetPriceUsd: 1,
  suppliedUsd: 1_000_000,
  borrowedUsd: utilizationPct * 10_000,
  availableUsd: 1_000_000 - utilizationPct * 10_000,
  supplyApyPct,
  borrowAprPct: 5.2,
  reserveFactorPct: 10,
  utilizationPct,
})
const marketsOf = (...snaps: ReturnType<typeof snap>[]) => mergeConvexLendSnapshots(emptyLendSystemState("w"), snaps)

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
afterEach(() => vi.unstubAllEnvs())

describe("Earn markets on a test network (S7-09)", () => {
  it("add up: borrowed and available split the real deposits, and the APY is what that borrowing earns", () => {
    // GHO earned "<0.01%" with a few hundred dollars borrowed out of millions.
    const gho = marketsOf(snap("GHO", 0.004, 0.003)).markets.gho!
    const share = fixtureUtilizationPct(11155111, "GHO", 0)! / 100
    expect(gho.utilization).toBeCloseTo(share, 12)
    expect(gho.totalSuppliedUsd).toBe(1_000_000)
    expect(gho.totalBorrowedUsd! + gho.availableLiquidityUsd!).toBeCloseTo(1_000_000, 3)
    expect(gho.supplyApy).toBeCloseTo(0.052 * share * 0.9, 12)
    expect(gho.totalApy).toBeCloseTo(gho.supplyApy + gho.rewardsApy, 12)
  })

  it("leave no dead APY on the page, its hero included", () => {
    const state = marketsOf(...["GHO", "USDC", "USDT", "USDe", "USDS", "tBTC", "WETH"].map((symbol) => snap(symbol, 0, 0)))
    const page = buildLendPageData("w", state)
    const rows = page.assetGroups.flatMap((group) => group.rows)
    expect(rows).toHaveLength(7)
    for (const row of rows) expect(row.supplyApyValue).toBeGreaterThan(0.01)
    expect(page.featuredGho!.supplyApyPct).toBeGreaterThan(1)
  })

  it("show the real figures once people borrow, on a mainnet, and with the switch off", () => {
    expect(marketsOf(snap("USDC", 3.1, 61)).markets.usdc!.supplyApy).toBeCloseTo(0.031, 12)
    expect(marketsOf(snap("USDC", 0, 0, 1)).markets.usdc!.supplyApy).toBe(0)
    vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "off")
    expect(marketsOf(snap("USDC", 0, 0)).markets.usdc!.supplyApy).toBe(0)
  })

  it("keep a page's stored stats from overwriting the figures it shows", () => {
    const stats = [{ id: "supplyApy" }, { id: "utilization" }, { id: "borrowApy" }]
    expect(withoutFixtureStats(stats, { fixture: true })).toEqual([{ id: "borrowApy" }])
    expect(withoutFixtureStats(stats, {})).toBe(stats)
  })
})
