import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { HomeActionContextBar } from "@/app/components/home/home-action-context-bar"
import type { HomeCollateralPool } from "@/app/lib/home-view-model"

const pool: HomeCollateralPool = {
  id: "eth-usdc",
  name: "WETH / USDC",
  venue: "Uniswap",
  category: "Bluechip",
  collateralUsd: 4_200,
  maxLtv: 70,
  borrowPowerUsd: 2_940,
  liquidationUsd: 3_360,
  pairApr: 8.7,
  visuals: [
    { symbol: "WETH", shortLabel: "W", bgClassName: "bg-indigo-100", textClassName: "text-indigo-600" },
    { symbol: "USDC", shortLabel: "U", bgClassName: "bg-sky-100", textClassName: "text-sky-700" },
  ],
}

describe("HomeActionContextBar", () => {
  afterEach(() => {
    cleanup()
  })

  it("shows the selected collateral value in card mode", () => {
    render(<HomeActionContextBar pool={pool} onOpenPool={() => undefined} />)

    expect(screen.getByText("$4,200.00")).toBeInTheDocument()
  })

  it.each([
    ["Uniswap v3", "v3 · 0.01%"],
    ["Uniswap v4", "v4 · 0.01%"],
  ])("names a %s pool's venue beside the label, never in the pill", (venue, line) => {
    const lp = { ...pool, name: "GHO / USDC", venue, feeTier: "0.01%", category: `${venue} 0.01%` }
    for (const variant of ["card", "inset"] as const) {
      render(<HomeActionContextBar pool={lp} onOpenPool={() => undefined} variant={variant} showValue={false} />)
      expect(screen.getByTestId("pool-venue")).toHaveTextContent(line)
      expect(screen.getByText("GHO / USDC")).toBeInTheDocument()
      cleanup()
    }
  })
})
