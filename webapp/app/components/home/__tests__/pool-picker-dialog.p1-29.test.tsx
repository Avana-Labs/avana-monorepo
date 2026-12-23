import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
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
  it.each([
    ["remove", "Select pool"],
    ["repay", "Select pool"],
  ] as const)("P1-29 closes the %s picker overlay after selection", (mode, title) => {
    const onOpenChange = vi.fn()
    const onSelect = vi.fn()
    render(
      <PoolPickerDialog open onOpenChange={onOpenChange} selectedPoolId="" onSelect={onSelect} mode={mode} rows={[row()]} />,
    )

    expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /WETH \/ USDC/i }))
    expect(onSelect).toHaveBeenCalledWith("eth-usdc")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("C15 lists the wallet's accounts as given, each with its value and health factor", () => {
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

  it("C15 groups the LP in the wallet under its own header, and choosing it leads to Pledge", () => {
    const onSelect = vi.fn()
    const onPledge = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <PoolPickerDialog
        open
        onOpenChange={onOpenChange}
        selectedPoolId="eth-usdc"
        onSelect={onSelect}
        onPledge={onPledge}
        mode="borrow"
        browseHref="/borrow"
        rows={[row(), row({ id: "link-weth", name: "LINK / WETH", source: "wallet", valueUsd: 3_000, healthFactor: null })]}
      />,
    )
    const dialog = screen.getByRole("dialog", { name: "Select pool" })
    const text = dialog.textContent ?? ""
    expect(text.indexOf("Pledged positions")).toBeLessThan(text.indexOf("WETH / USDC"))
    expect(text.indexOf("In your wallet")).toBeGreaterThan(text.indexOf("WETH / USDC"))
    expect(text.indexOf("In your wallet")).toBeLessThan(text.indexOf("LINK / WETH"))

    const walletRow = within(dialog).getByRole("button", { name: /LINK \/ WETH/ })
    // Its group's title says where it is: no action word under the pair (SM-1).
    expect(walletRow).not.toHaveTextContent("Pledge")
    fireEvent.click(walletRow)
    expect(onPledge).toHaveBeenCalledWith("link-weth")
    expect(onSelect).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("C15 links to every market once, under the rows", () => {
    const onOpenChange = vi.fn()
    render(
      <PoolPickerDialog
        open
        onOpenChange={onOpenChange}
        selectedPoolId=""
        onSelect={() => undefined}
        mode="borrow"
        browseHref="/borrow"
        rows={[]}
      />,
    )
    expect(screen.getByText("No LP yet")).toBeInTheDocument()
    const links = screen.getAllByRole("link", { name: "Browse all markets" })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute("href", "/borrow")
    fireEvent.click(links[0]!)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    ["repay", "No debt to repay here"],
    ["remove", "No collateral"],
    ["claim", "No fees yet"],
  ] as const)("C15 says when the %s picker has nothing to list, with no market link", (mode, empty) => {
    render(<PoolPickerDialog open onOpenChange={() => undefined} selectedPoolId="" onSelect={() => undefined} mode={mode} rows={[]} />)
    expect(screen.getByText(empty)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Browse all markets" })).toBeNull()
  })

  it("an empty repay picker says loop debt is repaid from Loop, and leads there", () => {
    const onOpenChange = vi.fn()
    render(<PoolPickerDialog open onOpenChange={onOpenChange} selectedPoolId="" onSelect={() => undefined} mode="repay" rows={[]} />)
    expect(screen.getByText("Debt inside a loop is repaid from Loop.")).toBeInTheDocument()
    const link = screen.getByRole("link", { name: "Go to Loop" })
    expect(link).toHaveAttribute("href", "/loop")
    fireEvent.click(link)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  // Josue (21 Dec): two short lines, never cut: the pair alone, then the venue's logo and "v3 · 0.30%" or the weights;
  // no Max LTV, and the box as tall as its rows.
  it("names each row by its pair, then a short pool line with the venue's logo", () => {
    render(
      <PoolPickerDialog
        open
        onOpenChange={() => undefined}
        selectedPoolId=""
        onSelect={() => undefined}
        mode="claim"
        rows={[
          {
            ...row({ id: "weth-usdc", name: "WETH / USDC" }),
            pool: { ...pool, id: "weth-usdc", venue: "Uniswap v3 Blue-Chip LPs", category: "Uniswap v3 Blue-Chip LPs 0.30%" },
          },
          {
            ...row({ id: "weth-aave" }),
            pool: { ...pool, id: "weth-aave", name: "80/20 WETH/AAVE", venue: "Balancer Weighted LPs", category: "Balancer Weighted LPs 0.30%" },
          },
        ]}
      />,
    )
    const dialog = screen.getByRole("dialog", { name: "Select pool" })
    expect(dialog.textContent).not.toContain("Max LTV")
    expect(dialog.textContent).not.toContain("Blue-Chip")
    const uni = within(dialog).getByRole("button", { name: /WETH \/ USDC/ })
    expect(uni).toHaveTextContent("v3 · 0.30%")
    expect(uni.querySelector("img")).not.toBeNull()
    const weighted = within(dialog).getByRole("button", { name: /WETH \/ AAVE/ })
    expect(weighted).toHaveTextContent("80/20 weighted")
    expect(weighted.textContent).not.toContain("80/20 WETH")
    expect(dialog.querySelector(".truncate")).toBeNull()
    expect(dialog.innerHTML).not.toMatch(/\bh-\[min\(/)
  })
})
