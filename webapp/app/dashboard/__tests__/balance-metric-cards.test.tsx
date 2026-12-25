import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DashboardCreditOverviewSection,
} from "@/app/dashboard/dashboard-metric-section"

vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts: true }),
  useOptionalLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD" }),
}))

afterEach(() => cleanup())

describe("Borrow Balance metric cards", () => {
  it("renders all eight wallet-level Borrow Balance metrics", () => {
    render(
      <DashboardCreditOverviewSection
        title="Borrow Balance"
        metrics={{
          netValueUsd: 12_000,
          collateralValueUsd: 20_000,
          totalBorrowedUsd: 8_000,
          availableToBorrowUsd: 4_500,
          healthFactor: 2.05,
          liquidationBufferUsd: 6_400,
          netApyPct: 3.25,
          interestOwedUsd: 42,
        }}
      />,
    )

    for (const label of [
      "Net Value",
      "Collateral Value",
      "Total Borrowed",
      "Available to Borrow",
      "Health Factor",
      "Liquidation Buffer",
      "Net APY",
      "Interest Owed",
    ]) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    expect(screen.getByText("2.05")).toBeTruthy()
    expect(screen.getByText("3.25%")).toBeTruthy()
    expect(screen.queryByText("Total Collateral")).toBeNull()
  })

  it("renders no liquidation buffer for a debt-free wallet", () => {
    render(
      <DashboardCreditOverviewSection
        title="Borrow Balance"
        metrics={{
          netValueUsd: 351_809,
          collateralValueUsd: 351_809,
          totalBorrowedUsd: 0,
          availableToBorrowUsd: 249_754,
          healthFactor: null,
          liquidationBufferUsd: null,
          netApyPct: 2,
          interestOwedUsd: 0,
        }}
      />,
    )

    expect(screen.getAllByText("—")).toHaveLength(2)
    expect(screen.queryByText("$284,276")).toBeNull()
  })
})
