import { render, cleanup, } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { SuppliesPanel } from "../supplies-table"
import type { SupplyRowContext } from "@/app/lib/data/borrow-position-types"

const visuals = [
  { symbol: "WETH", shortLabel: "E", bgClassName: "bg-sky-100", textClassName: "text-sky-700" },
  { symbol: "USDC", shortLabel: "U", bgClassName: "bg-emerald-100", textClassName: "text-emerald-700" },
] as [
  { symbol: string; shortLabel: string; bgClassName: string; textClassName: string },
  { symbol: string; shortLabel: string; bgClassName: string; textClassName: string },
]

// A dust-sized collateral position that nonetheless shares a spoke holding much
// larger collateral: its Borrow Power / Health Factor reflect the whole spoke, not
// the $2 in this row. The mobile card must label the health figure as scope-level
// rather than imply a per-row figure.
const tinyRow: SupplyRowContext = {
  pool: {
    id: "uni-v3-bluechip-weth-usdc",
    name: "WETH / USDC",
    venue: "Uniswap",
    category: "Uniswap 0.05%",
    collateralUsd: 2,
    maxLtv: 71,
    borrowPowerUsd: 3_700,
    liquidationUsd: 4_100,
    pairApr: 3.4,
    visuals,
  },
  borrowedUsd: 0,
  remainingBorrowPowerUsd: 3_700,
  liquidationThresholdUsd: 4_100,
  healthFactor: 4.57,
  pairApr: 3.4,
  feesUsd: 0,
  feesLabel: "$0.00",
}

describe("SuppliesPanel column scope", () => {
  it("shows No debt instead of a liquidation value when nothing in scope is borrowed", () => {
    const { container } = render(
      <SuppliesPanel
        rows={[{ ...tinyRow, healthFactor: Number.POSITIVE_INFINITY }]}
        totals={{ collateral: 2, borrowed: 0, available: 0, fees: 0, averageHf: null }}
        showSummary={false}
      />,
    )
    expect(container.textContent).toMatch(/No debt/)
    expect(container.textContent).not.toMatch(/Liq\./)
  })

  afterEach(() => {
    cleanup()
  })
})

describe("SuppliesPanel: an account whose price feed fails (F-052)", () => {
  it("says Price unavailable and shows no $0 figures for it", () => {
    const { getByTestId, container } = render(
      <SuppliesPanel
        rows={[
          {
            ...tinyRow,
            pool: { ...tinyRow.pool, collateralUsd: 0, borrowPowerUsd: 0, liquidationUsd: 0 },
            remainingBorrowPowerUsd: 0,
            liquidationThresholdUsd: 0,
            healthFactor: null,
            priceUnavailable: true,
          },
        ]}
        totals={{ collateral: 0, borrowed: 0, available: 0, fees: 0, averageHf: null }}
        showSummary={false}
      />,
    )
    expect(getByTestId("supply-price-unavailable")).toHaveTextContent("Price unavailable")
    expect(container.textContent).not.toMatch(/\$0(\.00)?(?!\d)/)
  })
})
