import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts: true }),
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

import { STAT_CARD_CLASS } from "@/app/lib/ui/type-scale"
import { stubWindowWidth, unstubWindow } from "@/app/lib/ui/__tests__/window-width-test-utils"
import { LoopHero } from "../loop-hero"

afterEach(() => {
  cleanup()
  unstubWindow()
})

const metrics = { totalLiquidityUsd: 12_400_000, marketCount: 18, averageMaxApy: 0.0842, averageMaxLeverage: 4.37 }

// MB5: a phone saw only Total Deposits; Avg Net APY and Avg Leverage were desktop-only. Since 23 Dec the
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

describe("the Loop hero in a window of known width", () => {
  it("draws the phone's row alone on a phone", () => {
    stubWindowWidth(375)
    render(<LoopHero metrics={metrics} />)
    expect(within(screen.getByTestId("loop-hero-phone-stats")).getByText("8.42%")).toBeInTheDocument()
    expect(screen.queryByText("Total Deposits")).not.toBeInTheDocument()
    expect(screen.getAllByText("8.42%")).toHaveLength(1)
  })

  it("draws the wider layout alone from 768", () => {
    stubWindowWidth(768)
    render(<LoopHero metrics={metrics} />)
    expect(screen.getByText("Total Deposits")).toBeInTheDocument()
    expect(screen.queryByTestId("loop-hero-phone-stats")).not.toBeInTheDocument()
    expect(screen.getAllByText("8.42%")).toHaveLength(1)
  })
})
