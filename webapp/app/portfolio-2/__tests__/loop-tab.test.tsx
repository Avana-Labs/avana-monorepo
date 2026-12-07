import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import type { MarketPlacement } from "../borrow-groups"
import { groupLoopsBySpoke } from "../loop-groups"

vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkModeUndeployed: () => false,
}))

import { LoopTab } from "../tabs/loop-tab"

afterEach(cleanup)

const token = (symbol: string, index: number) => ({
  address: `0x${index.toString(16).padStart(40, "0")}` as `0x${string}`,
  symbol,
  decimals: 6,
  priceUsd: 1,
})

function market(pool: string, pairLabel: string, [token0, token1]: [string, string], index: number): LoopMarket {
  return {
    id: `${pool}--gho`,
    chainId: 31337,
    marketId: String(index),
    integrationId: 1,
    poolSlug: pool,
    poolId: `0x${String(index).repeat(64).slice(0, 64)}`,
    hook: "0x0000000000000000000000000000000000000003",
    pairLabel,
    token0: token(token0, index * 10),
    token1: token(token1, index * 10 + 1),
    debt: { ...token("GHO", index * 10 + 2), reserveId: "8", borrowApy: 0.05 },
    feeMode: "stable",
    bands: [],
    tickLower: -10,
    tickUpper: 10,
    collateralFactor: 0.9,
    minHealthFactor: 1.05,
    maxLeverage: 10,
    swapFeeApr: 0.0079,
    donations24hUsd: 0,
    netApyAtMax: 0,
    tvlUsd: 0,
    availableLiquidityUsd: null,
    status: "active",
  }
}

function loop(loopMarket: LoopMarket, collateralValueUsd: number, debtValueUsd: number, healthFactor: number): DashboardLoopRow {
  const position: LoopPosition = {
    id: `loop:31337:${loopMarket.marketId}:0x1`,
    marketSlug: loopMarket.poolSlug,
    chainId: 31337,
    marketId: loopMarket.marketId,
    positionKey: `0x${"0".repeat(63)}1`,
    tickLower: -10,
    tickUpper: 10,
    liquidity: 1_000_000n,
    collateralValueUsd,
    debtValueUsd,
    healthFactor,
    collateralFactor: 0.9,
    leverage: collateralValueUsd / (collateralValueUsd - debtValueUsd),
    debtReserveIds: ["8"],
    sharesAccount: false,
  }
  return { position, market: loopMarket, netApyPct: 18.4 }
}

const placements: Record<string, MarketPlacement> = {
  "pool-a": { spokeId: "s1", venue: "Avana Stable", hub: "Ethereum Hub", dex: "Uniswap V4" },
  "pool-b": { spokeId: "s2", venue: "Avana Blue Chip", hub: "Ethereum Hub", dex: "Uniswap V4" },
}

function renderLoopTab() {
  const rows = [
    loop(market("pool-a", "USDC / USDT", ["USDC", "USDT"], 1), 10_000, 5_000, 1.8),
    loop(market("pool-b", "WETH / USDC", ["WETH", "USDC"], 2), 30_000, 9_000, 2.7),
  ]
  const loops = { rows, groups: groupLoopsBySpoke(rows, (slug) => placements[slug]), available: [], loading: false }
  return render(
    <DisplayPreferencesProvider>
      <LoopTab loops={loops} />
    </DisplayPreferencesProvider>,
  )
}

// P23: the Loop tab's positions in the /borrow list table, with Loop's own columns.
describe("Portfolio 2 Loop tab", () => {
  it("lists every loop in one table under its header row, riskiest first, with no group card", () => {
    renderLoopTab()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(1)
    expect(screen.queryByRole("button", { name: "Collapse" })).toBeNull()
    const cells = within(tables[0]!).getAllByRole("columnheader")
    // A header's label from sm: a phone figure's header also names its sub-line on phones (M1, P32).
    const headers = cells.map((cell) => (cell.querySelector(":scope > span.max-sm\\:hidden") ?? cell).textContent)
    // M1: the columns that fit the page's main column whole; the leverage sits under the net APY.
    expect(headers).toEqual(["#", "Asset", "Collateral", "Net APY", "Health factor", "Quick actions"])
    // C49: a phone's one figure is picked from the column's menu, Net APY first.
    expect(cells[3]!.querySelector("[data-testid=phone-figure-menu]")?.textContent).toBe("Net APY")
    const rows = screen.getAllByTestId("portfolio2-account-row")
    expect(rows).toHaveLength(2)
    // Riskiest first: health 1.80 before 2.70.
    expect(rows[0]!.textContent).toContain("USDC / USDT")
    expect(rows[1]!.textContent).toContain("WETH / USDC")
    expect(rows.map((row) => row.textContent).join(" ")).toContain("2.0×")
  })

  it("ends each loop row on Loop, and opens Loop, Deleverage and its cards with Close under them", () => {
    renderLoopTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).getByRole("link", { name: /^Loop$/ }).getAttribute("href")).toContain("/actions/loop/loop")
    expect(within(row).queryByRole("link", { name: /Deleverage/ })).toBeNull()
    fireEvent.click(within(row).getAllByRole("button")[0]!)
    const actions = screen.getByTestId("portfolio2-account-actions")
    expect(within(actions).getByRole("link", { name: /^Loop$/ }).getAttribute("href")).toContain("/actions/loop/loop")
    expect(within(actions).getByRole("link", { name: /Deleverage/ }).getAttribute("href")).toContain(
      "/actions/loop/deleverage",
    )
    expect(screen.getByRole("heading", { level: 4, name: "Credit Health" })).toBeTruthy()
    expect(screen.getByRole("heading", { level: 4, name: "Borrowing Power" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Close" }).getAttribute("href")).toContain("/actions/loop/close")
  })

  // M1: no width scrolls the table. Below sm a loop keeps its Asset and its net APY, right-aligned with the
  // position's value under it; the collateral and health factor come back from sm; from xl the row ends on Loop.
  it("fits its loops whole at every width: on a phone, #, the asset, then the net APY", () => {
    renderLoopTab()
    const table = screen.getAllByRole("table")[0]!
    expect(table.className).toContain("!min-w-0")
    expect(Number.parseFloat(table.style.minWidth)).toBeLessThanOrEqual(732)
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.className)
    expect(headers[0]).toContain("sm:max-xl:hidden")
    expect(headers[2]).toContain("max-sm:hidden")
    expect(headers[3]).toContain("max-sm:text-right")
    expect(headers[3]).not.toMatch(/max-(sm|xl):hidden/)
    expect(headers[4]).toContain("max-sm:hidden")
    expect(headers[5]).toContain("max-xl:hidden")
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).queryByText(/^Position \$/)).toBeNull()
    expect(within(row).getByText(/^at \d\.\d×$/).className).toContain("max-sm:hidden")
  })

  it("opens on four figures, as the Earn tab does: equity, net APR, collateral and the lowest health factor", () => {
    renderLoopTab()
    for (const label of ["Equity", "Net APR", "Total collateral", "Lowest health factor"]) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    // Equity is collateral less debt over every loop: (10,000 - 5,000) + (30,000 - 9,000).
    expect(screen.getByText("Lowest health factor").parentElement!.textContent).toContain("1.80")
  })
})
