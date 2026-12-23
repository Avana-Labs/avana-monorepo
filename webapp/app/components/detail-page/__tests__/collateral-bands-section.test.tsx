import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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

const full = (overrides: Partial<CollateralBand>) =>
  band({ kind: "full", tickLower: -887200, tickUpper: 887200, priceLower: null, priceUpper: null, priceInside: true, ...overrides })

/** Three fee tiers, two ranges each: what the page drew as six cards (S7-104). */
const threeTiers = [
  full({ slug: "a-full", marketId: "1", feeTier: "0.05%", tvlUsd: 100 }),
  band({ slug: "a-custom", marketId: "2", feeTier: "0.05%", tvlUsd: 100 }),
  full({ slug: "b-full", marketId: "3", feeTier: "0.3%", tvlUsd: 100 }),
  band({ slug: "b-custom", marketId: "4", feeTier: "0.3%", tvlUsd: 900 }),
  full({ slug: "c-full", marketId: "5", feeTier: "1%", tvlUsd: 0 }),
  band({ slug: "c-custom", marketId: "6", feeTier: "1%", tvlUsd: 0 }),
]

const show = (bands: CollateralBand[], ownSlug?: string) =>
  render(<CollateralBandsSection bands={bands} token0Symbol="WETH" token1Symbol="USDC" ownSlug={ownSlug} />)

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
  it("shows one market of a pair at a time, with its eight figures", () => {
    const { container } = show(threeTiers)
    expect(container.querySelectorAll("[data-testid^='collateral-band-']")).toHaveLength(1)
    expect(container.querySelectorAll("article")).toHaveLength(8)
    for (const label of [
      "Total Pledged",
      "Borrowed",
      "Available to borrow",
      "Pledged positions",
      "Price range",
      "Max LTV",
      "Liquidation threshold",
      "Liquidation bonus",
    ])
      expect(within(container.querySelector("[data-testid^='collateral-band-']")!).getByText(label)).toBeInTheDocument()
    expect(screen.getByText("Only these fee tiers can be pledged")).toBeInTheDocument()
  })

  // R2#19 / B17: every pool opens on its lowest fee tier's Full range, whichever holds more, so the section opens the
  // same way everywhere.
  it("opens on the lowest tier's Full range, and changes tier and range on a click", () => {
    show(threeTiers)
    expect(screen.getByRole("radio", { name: "0.05%" })).toBeChecked()
    expect(screen.getByRole("radio", { name: "Full range" })).toBeChecked()
    expect(screen.getByTestId("collateral-band-1")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("radio", { name: "1%" }))
    expect(screen.getByTestId("collateral-band-5")).toBeInTheDocument()
    expect(screen.getByText("Any price")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("radio", { name: "Custom range" }))
    expect(screen.getByTestId("collateral-band-6")).toBeInTheDocument()
  })

  it("opens on the wallet's own LP once it is known, unless the reader picked", () => {
    const { rerender } = show(threeTiers)
    rerender(<CollateralBandsSection bands={threeTiers} token0Symbol="WETH" token1Symbol="USDC" ownSlug="a-full" />)
    expect(screen.getByTestId("collateral-band-1")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("radio", { name: "1%" }))
    rerender(<CollateralBandsSection bands={threeTiers} token0Symbol="WETH" token1Symbol="USDC" ownSlug="b-full" />)
    expect(screen.getByTestId("collateral-band-5")).toBeInTheDocument()
  })

  it("has no tier picker for a pair with one fee tier", () => {
    show(threeTiers.slice(0, 2))
    expect(screen.queryByRole("radiogroup", { name: "Fee tier" })).toBeNull()
    expect(screen.getByText("Only the 0.05% fee tier can be pledged")).toBeInTheDocument()
  })

  it("shows the newer active range when a pool lists two Custom ranges", () => {
    show([
      band({ slug: "wide", marketId: "8", feeTier: "0.05%", tickLower: -10643, tickUpper: 10641 }),
      band({ slug: "narrow", marketId: "9", feeTier: "0.05%", tickLower: -101, tickUpper: 100, tvlUsd: 0 }),
    ])
    expect(screen.getByTestId("collateral-band-9")).toBeInTheDocument()
  })

  it("shows the price range in prices, with no raw ticks", () => {
    const { container } = show([band({})])
    expect(screen.getByText("1,035–8,699")).toBeInTheDocument()
    expect(screen.getByText("USDC per WETH")).toBeInTheDocument()
    expect(container.innerHTML).not.toContain("206900")
  })

  it("places the price from the oracle prices when the pool's tick is not reported", () => {
    render(
      <TokenPricesContext.Provider value={{ weth: 3000, usdc: 1 }}>
        <CollateralBandsSection bands={[band({})]} token0Symbol="WETH" token1Symbol="USDC" />
      </TokenPricesContext.Provider>,
    )
    expect(screen.getByText("USDC per WETH · Inside")).toBeInTheDocument()
  })
})
