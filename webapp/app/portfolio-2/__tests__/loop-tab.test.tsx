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

// lp-row-final: the Loop tab's loops in the Portfolio's LP table, sharing Borrow's row, card, bar and sentence.
describe("Portfolio 2 Loop tab", () => {
  it("lists every loop under Asset, Collateral, Net APY and Health, riskiest first, with no group card", () => {
    renderLoopTab()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(1)
    expect(screen.queryByRole("button", { name: "Collapse" })).toBeNull()
    const headers = within(tables[0]!).getAllByRole("columnheader").map((cell) => cell.textContent)
    expect(headers).toEqual(["Asset", "Collateral", "Net APY", "Health", "Quick actions"])
    const rows = screen.getAllByTestId("portfolio2-account-row")
    expect(rows).toHaveLength(2)
    // Riskiest first: health 1.80 before 2.70.
    expect(rows[0]!.textContent).toContain("USDC / USDT")
    expect(rows[1]!.textContent).toContain("WETH / USDC")
    // Two lines: the pair, then the venue's logo and the loop's kind; the collateral over its debt; the net APY over
    // its leverage.
    const asset = within(rows[0]!).getByTestId("portfolio2-lp-asset")
    expect(asset.textContent).toContain("Loop")
    expect(within(asset).getByTestId("portfolio2-venue-icon")).toBeTruthy()
    expect(within(rows[0]!).getByText("$10,000.00")).toBeTruthy()
    expect(within(rows[0]!).getByText("Debt $5,000.00")).toBeTruthy()
    expect(within(rows[0]!).getByText("18.40%")).toBeTruthy()
    expect(within(rows[0]!).getByText("at 2.00×")).toBeTruthy()
    // Review 22 Dec: the row's health, so the tab's Lowest health factor can be traced to it (it gives way at lg).
    expect(within(rows[0]!).getByText("1.80")).toBeTruthy()
    const healthHeader = within(tables[0]!).getByRole("columnheader", { name: "Health" })
    expect(healthHeader.className).toContain("lg:max-xl:hidden")
    expect(rows[0]).not.toHaveTextContent("Fee APY")
  })

  it("ends each loop row on one Loop button and its menu; its card repeats no action", () => {
    renderLoopTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).getAllByRole("link")).toHaveLength(1)
    expect(within(row).getByRole("link", { name: "Loop" }).getAttribute("href")).toContain("/actions/loop/loop")
    fireEvent.click(row)
    const card = screen.getByTestId("portfolio2-lp-card")
    expect(screen.queryByText("Credit Health")).toBeNull()
    expect(within(row).getByRole("button", { name: /^Manage / })).toBeTruthy()
    // No action in the card (C23): the row's button and menu hold them, and on a phone the page's pinned bar.
    expect(within(card).queryAllByRole("link")).toHaveLength(0)
    expect(within(card).queryAllByRole("button")).toHaveLength(0)
  })

  // The table never scrolls: on a phone each loop stacks as a card.
  it("stacks its loops as cards on a phone, the button giving way to the chevron", () => {
    renderLoopTab()
    const table = screen.getAllByRole("table")[0]!
    expect(table.className.split(/\s+/)).toContain("max-md:block")
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(row.className).toContain("max-md:flex")
    expect(within(row).getByRole("link", { name: "Loop" }).closest(".max-md\\:hidden")).not.toBeNull()
  })

  // $10,000 collateral, $5,000 GHO debt at 5%, 0.79% fee APR, 90% collateral factor, no liquidation threshold reported.
  it("fills the loop's card and bases its sentence's net on the deposit", () => {
    renderLoopTab()
    fireEvent.click(screen.getAllByTestId("portfolio2-account-row")[0]!)
    const card = screen.getByTestId("portfolio2-lp-card")
    const cell = (label: string) => within(card).getByText(label).closest("div")!.querySelector("dd")!
    expect(cell("Health").textContent).toBe("1.80Moderate")
    expect(cell("Leverage").textContent).toBe("2.00×")
    // $5,000 of the $9,000 limit.
    expect(cell("Used").textContent).toBe("$5,000.0055.6%")
    expect(cell("Fee APY").textContent).toBe("+0.79%")
    expect(cell("Borrow APY").textContent).toBe("\u22125.00%")
    // No threshold reported: the bar draws no tick, and the legend says so with a dash.
    expect(within(card).queryByTestId("portfolio2-lp-bar-tick")).toBeNull()
    expect(card).toHaveTextContent("Liquidation at —")
    expect(card).toHaveTextContent("Debt 50% of collateral")
    // $79 earned, $250 paid, over the $5,000 deposit: −3.42%.
    expect(within(card).getByTestId("portfolio2-lp-summary").textContent).toBe(
      "Each year you earn $79.00 in fees and pay $250.00 in interest: net \u22123.42% on your deposit.",
    )
  })

  it("opens on four figures, as the Earn tab does: equity, net APY, collateral and the lowest health factor", () => {
    renderLoopTab()
    for (const label of ["Equity", "Net APY", "Total collateral", "Lowest health factor"]) {
      // Net APY is a column too: one name for the figure everywhere (S7-94).
      expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    }
    // Equity is collateral less debt over every loop: (10,000 - 5,000) + (30,000 - 9,000).
    expect(screen.getByText("Lowest health factor").parentElement!.textContent).toContain("1.80")
  })
})
