import { describe, expect, it } from "vitest"
import { formatLendMarketDropdownSublabel, formatLendMarketValueLabel } from "@/app/lib/lend-system/market-labels"

describe("Earn market labels", () => {
  it("name the market's category only, with no tier beside it", () => {
    for (const symbol of ["GHO", "USDC", "WETH", "WBTC", "AAVE"]) {
      const sublabel = formatLendMarketDropdownSublabel(symbol)
      expect(sublabel).not.toMatch(/Prime|Core|Native|Wrapped|Governance|Liquid/)
      expect(sublabel).not.toContain("·")
      expect(formatLendMarketValueLabel(symbol)).toBe(`${symbol} · ${sublabel}`)
    }
  })
})
