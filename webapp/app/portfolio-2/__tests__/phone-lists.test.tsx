import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { groupBorrowAccountsBySpoke, type MarketPlacement } from "../borrow-groups"
import { summaryRows, type PortfolioFigures } from "../portfolio-hero"
import { BorrowTab } from "../tabs/borrow-tab"
import type { UnpledgedPool } from "../unpledged-pools"

vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkModeUndeployed: () => false,
}))
vi.mock("../use-band-markets", () => ({ useBandMarkets: () => [] }))

import { LoopTab } from "../tabs/loop-tab"

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const placement: MarketPlacement = { spokeId: "s1", venue: "Uniswap v3", hub: "Hub", dex: "Uniswap v3" }

function pool(id: string, collateralUsd: number) {
  return {
    id,
    name: "WETH / USDC",
    venue: "Uniswap v3",
    feeTier: "0.30%",
    category: "lp",
    collateralUsd,
    maxLtv: 80,
    borrowPowerUsd: collateralUsd * 0.8,
    liquidationUsd: collateralUsd * 0.88,
    pairApr: 10,
    visuals: [
      { symbol: "WETH", shortLabel: "WE", bgClassName: "", textClassName: "" },
      { symbol: "USDC", shortLabel: "US", bgClassName: "", textClassName: "" },
    ],
  } as unknown as SupplyRowContext["pool"]
}

function account(id: string, collateralUsd: number, borrowedUsd: number, availableUsd: number) {
  const supply: SupplyRowContext = {
    pool: pool(id, collateralUsd),
    borrowedUsd,
    remainingBorrowPowerUsd: availableUsd,
    liquidationThresholdUsd: collateralUsd * 0.88,
    healthFactor: borrowedUsd > 0 ? (collateralUsd * 0.88) / borrowedUsd : Infinity,
    pairApr: 10,
    feesUsd: 0,
    feesLabel: "",
  }
  const debt: DebtRowContext = {
    id: `${id}:debt`,
    pool: pool(id, collateralUsd),
    debtAssetSymbol: "GHO",
    borrowedUsd,
    liquidationThresholdUsd: collateralUsd * 0.88,
    healthFactor: supply.healthFactor,
    borrowApr: 5,
    accruedInterestUsd: 1,
    dailyInterestUsd: 0.1,
  }
  return { supply, debt }
}

const lp = (id: string, name: string, valueUsd: number, borrowUsd: number): UnpledgedPool => ({
  row: {
    id,
    assetId: `${id}-lp`,
    symbol: name,
    name,
    amount: 1,
    valueUsd,
    isLpToken: true,
    sourceType: "wallet",
    sourcePositionId: id,
  } as unknown as DashboardWalletBalanceRow,
  marketId: id,
  borrowUsd,
})

function renderBorrow(accounts: ReturnType<typeof account>[], unpledged: UnpledgedPool[] = []) {
  const groups = groupBorrowAccountsBySpoke(
    accounts.map((entry) => entry.supply),
    accounts.filter((entry) => entry.debt.borrowedUsd > 0).map((entry) => entry.debt),
    () => placement,
  )
  return render(
    <DisplayPreferencesProvider>
      <BorrowTab groups={groups} loaded unpledged={unpledged} />
    </DisplayPreferencesProvider>,
  )
}

// S7-120 (Josue): the desktop panel stacked on a phone, with collateral, debt and health repeated.
describe("an open Borrow position on a phone", () => {
  it("shows its health and each figure once and one bar, with no button: the card opens its pool's page", () => {
    renderBorrow([account("a", 1_979.71, 500, 1_083.77)])
    expect(screen.queryByRole("table")).toBeNull()
    const card = screen.getByTestId("portfolio2-phone-position")
    for (const text of ["$1,979.71", "$500.00", "$1,083.77", "Collateral", "Debt", "Available"]) {
      expect(within(card).getAllByText(text)).toHaveLength(1)
    }
    expect(within(card).getByTestId("portfolio2-phone-health").textContent).toContain("3.48")
    expect(within(card).getAllByTestId("portfolio2-health-bar")).toHaveLength(1)
    // C23 (Josue, 21 Dec): "Borrow | Manage" was repeated under every position. One named link, no button.
    expect(within(card).queryAllByRole("button")).toHaveLength(0)
    const links = within(card).getAllByRole("link")
    expect(links).toHaveLength(1)
    expect(links[0]!.textContent).toBe("WETH / USDC")
    expect(links[0]!.getAttribute("href")).toBe("/borrow/collateral/a")
    expect(links[0]!.className).toContain("after:inset-0")
    // One account: the tab's totals would repeat the card.
    expect(screen.getByText("Total collateral").closest(".max-md\\:hidden")).not.toBeNull()
  })

  it("keeps the totals over two accounts, and no card carries a button or an action link", () => {
    renderBorrow([account("a", 1_979.71, 500, 1_083.77), account("b", 5_000, 0, 4_000)])
    expect(screen.getByText("Total collateral").closest(".max-md\\:hidden")).toBeNull()
    const free = screen.getAllByTestId("portfolio2-phone-position")[0]!
    expect(within(free).getByTestId("portfolio2-phone-health").textContent).toBe("No debt")
    expect(screen.queryAllByRole("button")).toHaveLength(0)
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/borrow/collateral/b",
      "/borrow/collateral/a",
    ])
  })

  // F31 (Josue, 23 Dec): two positions in one group read as one card. The Borrow and Loop tabs share this card.
  it("keeps 40px between two positions: 20px above and below each card, the first flush with its heading", () => {
    renderBorrow([account("a", 1_979.71, 500, 1_083.77), account("b", 5_000, 0, 4_000)])
    const cards = screen.getAllByTestId("portfolio2-phone-position")
    expect(cards.length).toBeGreaterThanOrEqual(2)
    for (const card of cards) {
      expect(card).toHaveClass("py-5", "first:pt-1")
      expect(card).not.toHaveClass("py-3.5")
    }
  })
})

// S7-91 (Josue): the Borrow tab never listed the LPs the wallet could pledge.
describe("Available to pledge", () => {
  const pools = [lp("p1", "WETH / USDC", 10_000, 7_272.73), lp("p2", "USDC / USDT", 5_000, 4_300)]

  it("lists each LP with what it could borrow; its row opens Pledge and comes back to this tab", () => {
    renderBorrow([], pools)
    const section = screen.getByTestId("portfolio2-available-to-pledge")
    const rows = within(section).getAllByTestId("portfolio2-wallet-pool")
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain("$7,272.73")
    expect(rows[0]!.textContent).toContain("of $10,000.00")
    // F30 (Josue, 23 Dec): the line under the phone figure shows, one line, cut rather than wrapped.
    const caption = within(rows[0]!).getByText("of $10,000.00")
    expect(caption).toHaveClass("block", "truncate")
    expect(caption.className).not.toMatch(/(^|\s)(max-(sm|md):)?hidden(\s|$)/)
    const href = within(rows[0]!).getByRole("link").getAttribute("href")!
    expect(href).toContain("/actions/borrow/supply?market=p1")
    expect(decodeURIComponent(href)).toContain("return=/portfolio?tab=borrow")
    expect(section.textContent).toContain("Borrow up to $11,572.73")
    // The list says what to do next: no empty note over it.
    expect(screen.queryByText(/No borrow accounts yet/)).toBeNull()
  })

  it("draws the same rows in the LP table with a Pledge button on a desktop", () => {
    vi.stubGlobal("matchMedia", undefined)
    renderBorrow([], pools)
    const table = within(screen.getByTestId("portfolio2-available-to-pledge")).getByRole("table")
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Pool",
      "Max LTV",
      "Value",
      "Can borrow",
      "Quick actions",
    ])
    expect(within(table).getAllByRole("link", { name: "Pledge" })).toHaveLength(2)
  })

  it("keeps the empty note for a wallet with no LP", () => {
    renderBorrow([])
    expect(screen.getByText("No borrow accounts yet. Pledge an LP position to borrow.")).toBeTruthy()
  })
})

const token = (symbol: string) => ({ address: "0x1" as `0x${string}`, symbol, decimals: 6, priceUsd: 1 })
const loopMarket = (netApyAtMax: number): LoopMarket =>
  ({
    id: `m${netApyAtMax}`,
    chainId: 1,
    marketId: "1",
    poolSlug: `pool${netApyAtMax}`,
    pairLabel: "USDC / WETH",
    token0: token("USDC"),
    token1: token("WETH"),
    debt: { ...token("GHO"), reserveId: "8", borrowApy: 0.05 },
    bands: [],
    collateralFactor: 0.8,
    maxLeverage: 6.7,
    targetLeverage: 5.1,
    swapFeeApr: 0.08,
    netApyAtMax,
    status: "active",
  }) as unknown as LoopMarket

function renderLoop(rows: DashboardLoopRow[], available: { market: LoopMarket; amount: number; valueUsd: number }[]) {
  return render(
    <DisplayPreferencesProvider>
      <LoopTab loops={{ rows, groups: [], available, loading: false } as never} />
    </DisplayPreferencesProvider>,
  )
}

// S7-122 and S7-94 (Josue: "This is bad"): one coin, desktop columns squeezed left, negative rates in green.
describe("Available to loop on a phone", () => {
  it("puts the pair on the left and its Net APY on the right, a loss never green, and the row opens Loop", () => {
    renderLoop([], [
      { market: loopMarket(0.162), amount: 1, valueUsd: 13_022 },
      { market: loopMarket(-0.1138), amount: 1, valueUsd: 500 },
    ])
    expect(screen.getByText("No open loops.")).toBeTruthy()
    const rows = screen.getAllByTestId("portfolio2-loop-available")
    expect(rows[0]!.textContent).toContain("USDC / WETH")
    expect(rows[0]!.textContent).not.toContain("GHO")
    expect(rows[0]!.textContent).toContain("$13,022.00 available · at 5.10×")
    expect(within(rows[0]!).getByText("+16.20%").className).toContain("text-foreground")
    const loss = within(rows[1]!).getByText("−11.38%")
    expect(loss.className).toContain("rose")
    expect(loss.className).not.toContain("success")
    const href = within(rows[0]!).getByRole("link").getAttribute("href")!
    expect(href).toContain("/actions/loop/loop?market=m0.162")
    expect(decodeURIComponent(href)).toContain("return=/portfolio?tab=loop")
    expect(screen.queryAllByRole("button")).toHaveLength(0)
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("draws an open loop as the Borrow card: health, three figures, one bar, and it opens the market's page", () => {
    const market = loopMarket(0.162)
    const position = {
      id: "l1",
      marketSlug: market.poolSlug,
      marketId: "1",
      collateralValueUsd: 10_000,
      debtValueUsd: 5_000,
      healthFactor: 1.6,
      collateralFactor: 0.8,
      leverage: 2,
      debtReserveIds: ["8"],
    } as unknown as LoopPosition
    renderLoop([{ position, market, netApyPct: 11 }], [])
    const card = screen.getByTestId("portfolio2-phone-position")
    for (const text of ["$10,000.00", "$5,000.00", "+11.00%"]) expect(within(card).getAllByText(text)).toHaveLength(1)
    expect(card.textContent).toContain("borrows GHO · 2.00×")
    expect(within(card).queryAllByRole("button")).toHaveLength(0)
    const links = within(card).getAllByRole("link")
    expect(links).toHaveLength(1)
    expect(links[0]!.textContent).toBe("USDC / WETH")
    expect(links[0]!.getAttribute("href")).toBe("/loop/markets/m0.162")
  })
})

// S7-89 (Josue circled three lines of $0.00 beside $19.5K of LPs and an Umbrella stake).
describe("the hero's summary rows", () => {
  const figures = (overrides: Partial<PortfolioFigures>): PortfolioFigures => ({
    netValueUsd: 1,
    netApyPct: null,
    suppliedUsd: 0,
    suppliedApyPct: null,
    borrowedUsd: 0,
    borrowedCaption: null,
    lowestHealthFactor: null,
    lowestHealthWhere: null,
    availableToBorrowUsd: 0,
    spokeCount: 0,
    ...overrides,
  })
  const labels = (overrides: Partial<PortfolioFigures>) => summaryRows(figures(overrides)).map((row) => row.label)

  // Josue, 22 Dec 2026: only what the chart draws, whatever else the wallet holds.
  it("lists only the chart's lines, whatever the wallet holds", () => {
    expect(labels({ stakedUsd: 99.96, lpBorrowUsd: 15_204, pledgedUsd: 1_979 })).toEqual(["Deposited", "Borrowed", "Health"])
    expect(labels({})).toEqual(["Deposited", "Borrowed", "Health"])
  })
})
