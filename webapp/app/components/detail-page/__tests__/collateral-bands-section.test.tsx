import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { CollateralBandsSection, humanBandRange } from "../collateral-bands-section"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const band = (overrides: Partial<CollateralBand>): CollateralBand => ({
  slug: "weth-usdc-custom",
  marketId: "2",
  kind: "custom",
  tickLower: -206900,
  tickUpper: -185610,
  priceLower: 1035.2,
  priceUpper: 8699.1,
  tvlUsd: 400,
  ltv: 0.85,
  liquidationThreshold: 0.85,
  liquidationBonus: 0.05,
  capacityUsedUsd: 42.52,
  capacityRemainingUsd: 297.45,
  priceInside: null,
  positions: 2,
  status: "active",
  venueHref: null,
  ...overrides,
})

describe("humanBandRange", () => {
  it("quotes a range below 1 the other way round", () => {
    expect(humanBandRange(0.000004, 0.000031, "USDC", "WBTC")).toEqual({
      lower: "32,260",
      upper: "250,000",
      quote: "USDC",
      base: "WBTC",
    })
  })

  it("keeps both ends at one precision", () => {
    expect(humanBandRange(0.989951, 1.01005, "USDC", "USDT")).toMatchObject({ lower: "0.99", upper: "1.01" })
  })
})

describe("CollateralBandsSection", () => {
  it("shows the price range with its ticks in a tooltip, not as a row", () => {
    render(<CollateralBandsSection bands={[band({})]} token0Symbol="WETH" token1Symbol="USDC" />)
    expect(screen.queryByText("-206900 → -185610")).toBeNull()
    expect(screen.getByText("1,035–8,699 USDC per WETH")).toHaveAttribute("title", "Tick range: -206900 → -185610")
  })

  it("places the price from the oracle prices when the pool's tick is not reported", () => {
    render(
      <TokenPricesContext.Provider value={{ weth: 3000, usdc: 1 }}>
        <CollateralBandsSection
          bands={[band({ slug: "weth-usdc-full", marketId: "1", kind: "full", priceLower: null, priceUpper: null, priceInside: true }), band({})]}
          token0Symbol="WETH"
          token1Symbol="USDC"
        />
      </TokenPricesContext.Provider>,
    )
    expect(screen.getAllByText("Inside")).toHaveLength(2)
  })
})
