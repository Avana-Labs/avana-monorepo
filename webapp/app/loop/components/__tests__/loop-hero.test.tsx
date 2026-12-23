import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts: true }),
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

import { STAT_CARD_CLASS } from "@/app/lib/ui/type-scale"
import { LoopHero } from "../loop-hero"

afterEach(cleanup)

const metrics = { totalLiquidityUsd: 12_400_000, marketCount: 18, averageMaxApy: 0.0842, averageMaxLeverage: 4.37 }

// MB5 (4 Dec 2026): a phone saw only Total Deposits; Avg Net APY and Avg Leverage were desktop-only. Since 23 Dec the
// three figures sit on one line under one-word labels, centred in a grey card, as on Earn and Borrow, with no network tag.
describe("the Loop hero on phones", () => {
  it("shows Deposits, Net APY and Leverage in one centred row below md", () => {
    render(<LoopHero metrics={metrics} />)
    const row = screen.getByTestId("loop-hero-phone-stats")
    expect(row.className).toContain("md:hidden")
    expect(row.className).toContain("grid-cols-3")
    // In Rewards' grey card (Redeemable AVA's), so the three figures do not float on the page.
    expect(row.className.split(" ")).toEqual(expect.arrayContaining(STAT_CARD_CLASS.split(" ")))
    const cells = Array.from(row.children)
    expect(cells.map((cell) => cell.firstElementChild?.textContent)).toEqual(["Deposits", "Net APY", "Leverage"])
    for (const cell of cells) expect(cell.className).toContain("text-center")
    expect(within(row).getByText("8.42%")).toBeInTheDocument()
    expect(within(row).getByText("4.37×")).toBeInTheDocument()
  })

  it("keeps the wider layout from md, with Total Deposits and the two averages", () => {
    render(<LoopHero metrics={metrics} />)
    expect(screen.getByText("Total Deposits")).toBeInTheDocument()
    expect(screen.getByText("Avg Net APY")).toBeInTheDocument()
    expect(screen.getByText("Avg Leverage")).toBeInTheDocument()
  })
})
