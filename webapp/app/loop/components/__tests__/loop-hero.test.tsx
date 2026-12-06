import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts: true }),
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))
vi.mock("@/app/components/network-badge", () => ({ NetworkBadge: () => null }))

import { LoopHero } from "../loop-hero"

afterEach(cleanup)

const metrics = { totalLiquidityUsd: 12_400_000, marketCount: 18, averageMaxApy: 0.0842, averageMaxLeverage: 4.37 }

// MB5 (4 Dec 2026): a phone saw only Total Deposits; Avg Net APY and Avg Leverage were desktop-only.
describe("the Loop hero on phones", () => {
  it("shows Avg Net APY and Avg Leverage in a compact row below md, as Borrow's hero does", () => {
    render(<LoopHero metrics={metrics} />)
    const row = screen.getByTestId("loop-hero-phone-stats")
    expect(row.className).toContain("md:hidden")
    expect(row.className).toContain("grid-cols-2")
    expect(within(row).getByText("Avg Net APY")).toBeInTheDocument()
    expect(within(row).getByText("8.42%")).toBeInTheDocument()
    expect(within(row).getByText("Avg Leverage")).toBeInTheDocument()
    expect(within(row).getByText("4.37x")).toBeInTheDocument()
  })
})
