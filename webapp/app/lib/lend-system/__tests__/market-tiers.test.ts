import { describe, expect, it } from "vitest"
import { LEND_ASSET_GROUPS } from "@sandbox/app/lib/data/catalog/lend/asset-groups"
import { LEND_MARKET_TIERS, formatLendMarketValueLabel } from "@/app/lib/lend-system/market-labels"

describe("Lend market labels", () => {
  // A12 (Josue, 3 Dec 2026): the ETH deposit's Market row read "ETH · Volatile · Core"; it said "Native" before.
  it("names ETH's market Native, as the Lend catalog does", () => {
    expect(formatLendMarketValueLabel("ETH")).toBe("ETH · Volatile · Native")
    expect(formatLendMarketValueLabel("USDC")).toBe("USDC · Stable · Core")
    expect(formatLendMarketValueLabel("GHO")).toBe("GHO · Stable · Prime")
  })

  it("names every asset the Lend catalog lists with the catalog's market", () => {
    const rows = LEND_ASSET_GROUPS.flatMap((group) => group.rows)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect([row.symbol, LEND_MARKET_TIERS[row.symbol.toUpperCase()]]).toEqual([row.symbol, row.market])
  })
})
