import { describe, expect, it } from "vitest"
import { LEND_ASSET_GROUPS } from "@sandbox/app/lib/data/catalog/lend/asset-groups"
import { LEND_MARKET_TIERS, formatLendMarketValueLabel } from "@/app/lib/lend-system/market-labels"

describe("Lend market labels", () => {
  // A12 (Josue, 3 Dec 2026): the ETH deposit's Market row read "ETH · Volatile · Core"; it said "Native" before.
  it("names ETH's market Native, as the Lend catalog does", () => {
    expect(formatLendMarketValueLabel("ETH")).toBe("ETH · ETH Based · Native")
    expect(formatLendMarketValueLabel("USDC")).toBe("USDC · Forex Based · Core")
    // One category source: GHO is grouped as Earn's list groups it, "Forex Based", never "Stable" (Fable, 22 Dec).
    expect(formatLendMarketValueLabel("GHO")).toBe("GHO · Forex Based · Prime")
  })

  it("names every asset the Lend catalog lists with the catalog's market", () => {
    const rows = LEND_ASSET_GROUPS.flatMap((group) => group.rows)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect([row.symbol, LEND_MARKET_TIERS[row.symbol.toUpperCase()]]).toEqual([row.symbol, row.market])
  })
})
