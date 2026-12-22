import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowMarketSummaries, selectBorrowableAssets } from "@/app/lib/borrow-system/selectors"
import { fixtureFeeAprPct, fixtureUtilizationPct } from "@/app/lib/market-fixtures"
import { snapshotCandidates } from "@/app/components/hot-markets/hot-market-candidates"

const SPOKE = "0x00000000000000000000000000000000000000aa"
const visual = (symbol: string) => ({ symbol, shortLabel: symbol, bgClassName: "", textClassName: "" })
const base = {
  chainId: 11155111,
  spokeId: SPOKE,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableUsd: 0,
  utilizationPct: 0,
  supplyApyPct: 0,
  borrowAprPct: 5.22,
  tvlUsd: 0,
  volumeUsd: 0,
  feesUsd: 0,
}
const pool: ConvexMarketSnapshot = {
  ...base,
  slug: "sepolia-market-3-1",
  scope: "pool",
  name: "USDC / WETH",
  visuals: [visual("USDC"), visual("WETH")],
  tvlUsd: 2_000,
  maxLtvPct: 75,
}
const asset: ConvexMarketSnapshot = {
  ...base,
  slug: `${SPOKE}:usdc`,
  scope: "asset",
  symbol: "USDC",
  borrowedUsd: 350,
  availableUsd: 1_000_000,
  utilizationPct: 0.03,
}
const stateOf = (...rows: ConvexMarketSnapshot[]) => mergeConvexMarketSnapshots(emptyBorrowSystemState("w"), rows)

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
afterEach(() => vi.unstubAllEnvs())

describe("Borrow rows on a test network", () => {
  it("read the pair's one fee APR, and keep the pool's real pledged value and utilization (S7-43)", () => {
    const [row] = selectBorrowMarketSummaries(stateOf(pool, asset), "w")
    const pct = fixtureFeeAprPct(11155111, "USDC", "WETH")!
    expect(row!.aprMax).toBeCloseTo(pct, 9)
    expect(row!.tvlUsd).toBe(2_000)
    expect(row!.capacityFilledPct).toBe(0)
    expect(snapshotCandidates([pool], () => 1)[0]!.apyPct).toBe(pct)
  })

  it("read a debt token's one utilization, with less left to borrow and the real debt", () => {
    const [usdc] = selectBorrowableAssets(stateOf(pool, asset), "w")
    const pct = fixtureUtilizationPct(11155111, "USDC", 0)!
    expect(usdc!.utilization).toBe(pct)
    expect(usdc!.availableUsd).toBeCloseTo(1_000_000 * (1 - pct / 100), 3)
    expect(usdc!.totalBorrowedUsd).toBe(350)
    expect(usdc!.borrowApr).toBeCloseTo(5.22, 9)
  })

  it("are the chain's own on a mainnet and with the switch off", () => {
    const mainnet = [pool, asset].map((row) => ({ ...row, chainId: 1 }))
    expect(selectBorrowMarketSummaries(stateOf(...mainnet), "w")[0]!.aprMax).toBe(0)
    expect(selectBorrowableAssets(stateOf(...mainnet), "w")[0]!.utilization).toBe(0.03)
    vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "off")
    expect(selectBorrowMarketSummaries(stateOf(pool, asset), "w")[0]!.aprMax).toBe(0)
    expect(selectBorrowableAssets(stateOf(pool, asset), "w")[0]!.availableUsd).toBe(1_000_000)
  })
})
