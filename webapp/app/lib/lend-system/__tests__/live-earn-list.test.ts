import { describe, expect, it } from "vitest"
import { shownTvlUsd } from "@/app/earn/components/lend-hero"
import { rowTokenAmounts } from "@/app/earn/components/lend-asset-spokes"
import { installMarketAddresses } from "@/app/lib/market-address/book"
import { emptyLendSystemState, lendSnapshotsFromRows, mergeConvexLendSnapshots, type LendSnapshotRow } from "../market-hydration"
import { buildLendPageData, withFeaturedSparklines, withLiveLendMarkets } from "../read-model"

const row = (slug: string, symbol: string, supplyApyPct: number, suppliedUsd: number): LendSnapshotRow => ({
  slug,
  scope: "lend",
  symbol,
  name: symbol,
  category: symbol === "WETH" ? "crypto" : "stable",
  assetPriceUsd: symbol === "WETH" ? 3_000 : 1,
  suppliedUsd,
  borrowedUsd: suppliedUsd * 0.8,
  availableUsd: suppliedUsd * 0.2,
  utilizationPct: 80,
  supplyApyPct,
  borrowAprPct: supplyApyPct * 1.5,
})

const now = 1_000_000
const prices = {
  prices: [
    { symbol: "WETH", priceUsd: 3_000, updatedAt: now },
    { symbol: "USDT", priceUsd: 1, updatedAt: now },
  ],
  status: {},
}

const pageOf = (rows: LendSnapshotRow[]) =>
  buildLendPageData("guest-wallet", mergeConvexLendSnapshots(emptyLendSystemState("guest-wallet"), lendSnapshotsFromRows(rows, prices, now)))

installMarketAddresses([{ kind: "earn", id: "sepolia-ethereum-weth", path: "/earn/sepolia/weth" }])

describe("the Earn list on live figures", () => {
  it("shows the live rates in place of the served ones, keeping the served lines and links", () => {
    const served = withFeaturedSparklines(pageOf([row("sepolia-ethereum-weth", "WETH", 1.32, 30_000_000), row("test-hub-usdt", "USDT", 2.34, 10_000_000)]), {
      "test-hub-usdt": { points: [2.3, 2.34], timestamps: [1, 2] },
    })
    const servedUsdt = served.assetGroups.flatMap((group) => group.rows).find((entry) => entry.symbol === "USDT") as { href?: string }
    const live = withLiveLendMarkets(
      { ...served, assetGroups: served.assetGroups.map((group) => ({ ...group, rows: group.rows.map((entry) => (entry.symbol === "USDT" ? { ...entry, href: "/earn/test/usdt" } : entry)) })) },
      mergeConvexLendSnapshots(
        emptyLendSystemState("guest-wallet"),
        lendSnapshotsFromRows([row("sepolia-ethereum-weth", "WETH", 1.5, 30_000_000), row("test-hub-usdt", "USDT", 2.4, 10_000_000)], prices, now),
      ),
    )
    const rows = new Map(live.assetGroups.flatMap((group) => group.rows).map((entry) => [entry.symbol, entry as typeof entry & { supplyApyLabel?: string; href?: string }]))

    expect(rows.get("WETH")?.supplyApyLabel).toBe("1.50%")
    expect(rows.get("USDT")?.supplyApyLabel).toBe("2.40%")
    expect(live.markets.map((market) => market.apy)).toEqual([1.5, 2.4])
    // The browser's address book knows WETH's page; USDT keeps the one the server rendered.
    expect(rows.get("WETH")?.href).toBe("/earn/sepolia/weth")
    expect(servedUsdt.href).not.toBe("/earn/test/usdt")
    expect(rows.get("USDT")?.href).toBe("/earn/test/usdt")
    expect(live.featuredAssets["test-hub-usdt"]?.values).toEqual([2.3, 2.34])
  })

  it("prices the header's deposits as the rows do, so it is the sum of the groups", () => {
    const page = pageOf([row("sepolia-ethereum-weth", "WETH", 1.5, 30_000_000), row("test-hub-usdt", "USDT", 2.4, 10_000_000)])
    const shownPrice = (symbol: string) => (symbol === "WETH" ? 3_010 : 1)
    const header = page.markets.reduce((sum, market) => sum + (shownTvlUsd(market, shownPrice(market.symbol)) ?? 0), 0)
    const groups = page.assetGroups
      .flatMap((group) => group.rows)
      .reduce((sum, entry) => sum + (rowTokenAmounts(entry as never, shownPrice(entry.symbol)).depositsUsd ?? (entry as { totalDepositsSortValue?: number }).totalDepositsSortValue ?? 0), 0)

    expect(header).toBeCloseTo(30_100_000 + 10_000_000, 2)
    expect(header).toBeCloseTo(groups, 6)
  })
})
