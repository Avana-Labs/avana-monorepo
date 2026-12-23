import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
import { FeaturedGhoCard, ghoSavingsShown } from "../featured-gho-card"
import { buildLendFeaturedGho } from "@/app/lib/lend-system/read-model"
import type { LendMarket } from "@/app/lib/lend-system/model"

const market = (overrides: Partial<LendMarket>) =>
  ({
    marketId: "gho-a",
    asset: { symbol: "GHO", name: "GHO", priceUsd: 1 },
    assetPriceUsd: 1,
    supplyApy: 0.0512,
    totalSupplied: 1_000,
    ...overrides,
  }) as LendMarket

describe("Featured GHO card", () => {
  it("features the GHO market with the most supplied, from the live data", () => {
    const gho = buildLendFeaturedGho([
      market({ marketId: "usdc", asset: { symbol: "USDC", name: "USDC", priceUsd: 1 }, totalSuppliedUsd: 9e9 }),
      market({ marketId: "gho-a", totalSuppliedUsd: 1_000 }),
      market({ marketId: "gho-b", totalSuppliedUsd: 2_500_000, supplyApy: 0.04 }),
    ])
    expect(gho).toMatchObject({ marketId: "gho-b", supplyApyPct: 4, suppliedUsd: 2_500_000 })
    expect(gho?.suppliedTokens).toBeTypeOf("number")
    expect(gho?.unitPriceUsd).toBeTypeOf("number")
    expect(buildLendFeaturedGho([market({ asset: { symbol: "USDC", name: "USDC", priceUsd: 1 } })])).toBeNull()
  })

  it("shows the APY, the GHO deposited and a Deposit link to the GHO supply action", () => {
    const { getByText, getAllByRole, getByLabelText, queryByTestId, queryByText } = render(
      <FeaturedGhoCard gho={{ marketId: "gho-b", supplyApyPct: 4, suppliedUsd: 2_500_000, riskPremiumApyPct: 0.55 }} />,
    )
    expect(getByLabelText("GHO Savings")).toBeTruthy()
    expect(getByText("4.00%")).toBeTruthy()
    // The APY alone: the green premium stays on the table's rows and the detail page (Josue, 23 Dec 2026).
    expect(queryByTestId("risk-premium-label")).toBeNull()
    expect(queryByText("+0.55%")).toBeNull()
    // The card's own button from lg; below it the pinned bottom bar's (the phone rule: no buttons in cards).
    const links = getAllByRole("link", { name: "Deposit" })
    expect(links).toHaveLength(2)
    for (const link of links) expect(link.getAttribute("href")).toContain("/actions/lend/deposit")
    expect(links[0]).toHaveClass("max-lg:hidden", "bg-[#2EBA4A]", "text-white")
    expect(links[1]!.closest("[data-frame='mobile-bar']")).not.toBeNull()
  })

  it("shows the market's live numbers on every network, the rate the Deposit page shows (B3)", () => {
    const live = { marketId: "gho-b", supplyApyPct: 0, suppliedUsd: 20_280_000 }
    expect(ghoSavingsShown(live, "ethereum-sepolia")).toEqual(live)
    expect(ghoSavingsShown(live, "sandbox")).toEqual(live)
    expect(ghoSavingsShown(live, null)).toEqual(live)
  })

  it("is hidden when GHO is not listed", () => {
    const { container } = render(<FeaturedGhoCard gho={null} />)
    expect(container.innerHTML).toBe("")
  })
})
