import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { PoolPickerDialog } from "@/app/components/home/pool-picker-dialog"
import type { CollateralPickerRow } from "@/app/lib/borrow-system/collateral-picker"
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

const row = (overrides: Partial<CollateralPickerRow> & { id?: string; name?: string } = {}): CollateralPickerRow => ({
  pool: { ...pool, id: overrides.id ?? pool.id, name: overrides.name ?? pool.name },
  source: overrides.source ?? "pledged",
  valueUsd: overrides.valueUsd === undefined ? 4_200 : overrides.valueUsd,
  healthFactor: overrides.healthFactor === undefined ? 2 : overrides.healthFactor,
})

afterEach(cleanup)

describe("PoolPickerDialog", () => {

  it("lists the wallet's accounts as given, each with its value and health factor", () => {
    render(
      <PoolPickerDialog
        open
        onOpenChange={() => undefined}
        selectedPoolId=""
        onSelect={() => undefined}
        mode="borrow"
        rows={[
          row({ id: "wbtc-usdc", name: "WBTC / USDC", valueUsd: 20_000, healthFactor: Number.POSITIVE_INFINITY }),
          row({ id: "eth-usdc", valueUsd: 5_000, healthFactor: 2 }),
          row({ id: "dai-usdc", name: "DAI / USDC", valueUsd: null, healthFactor: null }),
        ]}
      />,
    )
    const names = screen.getAllByRole("button", { name: /USDC/ }).map((button) => button.textContent ?? "")
    expect(names).toHaveLength(3)
    expect(names[0]).toContain("WBTC / USDC")
    expect(names[0]).toContain("Health factor ∞")
    expect(names[1]).toContain("WETH / USDC")
    expect(names[1]).toContain("Health factor 2.00")
    // An account whose price is unavailable: its figures unknown, never $0.
    expect(names[2]).toContain("DAI / USDC")
    expect(names[2]).toContain("Health factor —")
    // One kind of row: no group headers.
    expect(screen.queryByText("Pledged positions")).toBeNull()
  })

  it("writes the health factor as the review and receipt do, never a second rounding", () => {
    render(
      <PoolPickerDialog
        open
        onOpenChange={() => undefined}
        selectedPoolId=""
        onSelect={() => undefined}
        mode="claim"
        rows={[row({ id: "eth-usdc", valueUsd: 5, healthFactor: 1.005 })]}
      />,
    )
    const [name] = screen.getAllByRole("button", { name: /USDC/ }).map((button) => button.textContent ?? "")
    expect(name).toContain("Health factor 1.01")
  })
})
