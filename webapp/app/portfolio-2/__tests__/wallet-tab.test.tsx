import type { ReactNode } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { PortfolioOverview } from "../portfolio-overview"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"

const state = vi.hoisted(() => ({
  balances: [] as unknown[] | undefined,
  basis: undefined as Record<string, number> | undefined,
  // The day's market series by price key; none by default, as when the series cannot be read.
  trends: {} as Record<string, number[]> | undefined,
  onboarding: undefined as { sinceMs: number | null; discountBps: number | null } | undefined,
  markets: {} as Record<string, unknown>,
  assets: {} as Record<string, unknown>,
  lendMarkets: null as Record<string, unknown> | null,
  bands: [] as unknown[],
  queryArgs: [] as unknown[],
  sandbox: false,
  sandboxSessions: null as unknown,
  chainStakes: null as null | import("@/app/lib/umbrella/use-umbrella-stakes").UmbrellaStakeRow[],
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    summary: (value: number) =>
      Math.abs(value) >= 1000 ? `$${Math.round(value).toLocaleString("en-US")}` : `$${value.toFixed(2)}`,
    price: (value: number) => `$${value.toFixed(2)}`,
    compact: (value: number) => `$${value}`,
    ctx: { currency: "USD", rate: 1, symbol: "$" },
  }),
}))
vi.mock("@/app/lib/prices/token-prices-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/prices/token-prices-context")>()
  const prices: Record<string, number> = { USDC: 1, WETH: 2_000 }
  return { ...actual, useCanonicalPriceFor: () => (symbol: string) => prices[symbol.toUpperCase()] }
})
vi.mock("@/app/lib/prices/use-price-trends", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/prices/use-price-trends")>()),
  usePriceTrends: () => state.trends,
}))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({
  useConvexProductWalletBalances: () => state.balances,
  refreshWalletBalances: vi.fn(),
  useConvexClaimBasis: () => state.basis,
  useConvexWalletOnboardingSummary: () => state.onboarding,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()
  return {
    ...actual,
    useBorrowSessionContextOptional: () => ({ state: { markets: state.markets, assets: state.assets } }),
    useLendSessionContextOptional: () => (state.lendMarkets ? { state: { markets: state.lendMarkets } } : null),
  }
})
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
// No edge copy: the band markets come from the live query below, whichever test runs first.
vi.mock("@/app/lib/convex/public-reads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/convex/public-reads")>()),
  usePublicRead: () => null,
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  isSandboxPage: () => state.sandbox,
  useIsSandbox: () => state.sandbox,
}))
vi.mock("@/app/lib/umbrella/use-umbrella-stakes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/umbrella/use-umbrella-stakes")>()
  return {
    ...actual,
    // A chain wallet's stakes, when a test sets them; the Sandbox's come from the real hook.
    useUmbrellaStakes: () =>
      state.chainStakes ? { rows: state.chainStakes, totalUsd: 0, loaded: true } : actual.useUmbrellaStakes(),
  }
})
vi.mock("@sandbox/app/lib/avana-session/avana-sessions-context", () => ({
  useOptionalAvanaSessions: () => state.sandboxSessions,
}))
vi.mock("convex/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("convex/react")>()
  return {
    ...actual,
    useQuery: (_ref: unknown, args: unknown) => {
      state.queryArgs.push(args)
      return args === "skip" ? undefined : state.bands
    },
  }
})

import { WalletTab } from "../tabs/wallet-tab"
import { ACCOUNT_TABLE_REFERENCE_PX, accountTableLayout } from "../tabs/account-table"
import {
  dayMovePct,
  dayStartUnitBasis,
  livePriceByAssetId,
  lpDayStartUnitBasis,
  recordedUnitBasis,
  walletPoolFacts,
  walletTabFigures,
} from "../tabs/wallet-tab-model"
import { actionLinkState } from "@/app/lib/action-system/action-links"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { formatApy } from "@/app/lib/format"
import { collateralPremiumLabel } from "@/app/lib/borrow-market-rows"
import { installMarketAddresses } from "@/app/lib/market-address/book"

// The pool the Pledge link names, so its address carries the pool's name.
installMarketAddresses([{ kind: "pool", id: "weth-usdc-full", path: "/borrow/sandbox/collateral/test-full/weth-usdc" }])

const WALLET = "wallet-live"

afterEach(() => {
  cleanup()
  state.balances = []
  state.basis = undefined
  state.trends = {}
  state.onboarding = undefined
  state.markets = {}
  state.assets = {}
  state.lendMarkets = null
  state.bands = []
  state.queryArgs = []
  state.sandbox = false
  state.sandboxSessions = null
  state.chainStakes = null
})

function renderTab(node: ReactNode = <WalletTab walletId={WALLET} />) {
  return render(<DisplayPreferencesProvider>{node}</DisplayPreferencesProvider>)
}

const usdc: UserAssetBalance = { id: "free-usdc", walletId: WALLET, assetId: "usdc", amount: 300, sourceType: "wallet" }
const weth: UserAssetBalance = { id: "free-weth", walletId: WALLET, assetId: "weth", amount: 2, sourceType: "wallet" }

function lp(overrides: Partial<UserAssetBalance> = {}): UserAssetBalance {
  return {
    id: "lp-full",
    walletId: WALLET,
    assetId: "weth-usdc-full",
    amount: 5,
    valueUsd: 700,
    symbol: "WETH-USDC",
    name: "WETH / USDC",
    isLpToken: true,
    ltvPct: 75,
    sourceType: "borrow_collateral_unpledged",
    sourcePositionId: "weth-usdc-full",
    ...overrides,
  }
}

function band(overrides: Partial<CollateralMarketDoc> = {}): CollateralMarketDoc {
  return {
    chainId: 1,
    marketId: "1",
    slug: "weth-usdc-full",
    kind: "full-range",
    active: true,
    pool: `0x${"ab".repeat(32)}`,
    tokenDecimals: [18, 6],
    bandLower: -887_272,
    bandUpper: 887_272,
    suppliedUsd8: "0",
    ltvBps: 7_500,
    collateralFactorBps: 8_000,
    maxLiquidationBonusBps: 10_500,
    paused: false,
    frozen: false,
    ...overrides,
  }
}

/** The table row that holds `text` (a figure's cents are drawn apart, so its whole text is read). */
function rowWith(text: string) {
  return screen.getAllByRole("row").find((row) => row.textContent?.includes(text)) as HTMLElement
}

/** A row's Unrealized P/L: its dollar line and the arrow and percent under it. */
function pnlOf(row: HTMLElement) {
  const change = within(row).queryByTestId("holdings-pnl-change")
  // The last figure: a table with a row-actions column ends on the row's button, after it.
  const cells = Array.from(row.querySelectorAll("td"))
  const withActions = row.closest("table")?.querySelector("th:last-child")?.textContent === "Quick actions"
  const cell = cells.at(withActions ? -2 : -1) as HTMLElement
  return { amount: cell.firstElementChild?.textContent ?? "", change: change?.textContent ?? null }
}

/** The stat whose label is `label`: its label over its value. */
/** The wallet's P/L total now shows in the Portfolio's Overview, which reads the same holdings as the tab. */
function renderTabWithOverview() {
  const lend = { data: { investments: [] }, tabData: { investments: [] }, tabReady: true } as never
  return renderTab(
    <>
      <WalletTab walletId={WALLET} />
      <PortfolioOverview walletId={WALLET} figures={OVERVIEW_FIGURES} lend={lend} />
    </>,
  )
}

const OVERVIEW_FIGURES = {
  netValueUsd: 0,
  netApyPct: null,
  suppliedUsd: 0,
  suppliedApyPct: null,
  borrowedUsd: 0,
  borrowedCaption: null,
  lowestHealthFactor: null,
  lowestHealthWhere: null,
  availableToBorrowUsd: 0,
  spokeCount: 0,
}

function statText(label: string) {
  const term = within(screen.getByTestId("portfolio2-overview")).getByText(label)
  return term.parentElement?.textContent ?? ""
}

describe("Portfolio 2 WalletTab", () => {

  it("lists unpledged LPs only, each with its range, Max LTV, value and range status, opening its Pledge", () => {
    state.balances = [usdc, lp(), lp({ id: "lp-pledged", amount: 1, valueUsd: 900, sourceType: "borrow_collateral_pledged" })]
    state.markets = {
      "weth-usdc-full": {
        display: { venue: "Uniswap V3" },
        listPremiumBps: 3_500,
        relations: { supportedBorrowAssetIds: ["usdc-debt"] },
      },
    }
    // The pool lends USDC only (at a 4% base APR): the premium is read on it, not on WETH listed first in the Spoke.
    state.assets = {
      "weth-debt": { id: "weth-debt", borrowConfig: { baseBorrowAprWad: 20_000_000_000_000_000n } },
      "usdc-debt": { id: "usdc-debt", borrowConfig: { baseBorrowAprWad: 40_000_000_000_000_000n } },
    }
    state.bands = [band(), band({ slug: "weth-usdc-custom", marketId: "2", kind: "custom-range", bandLower: -100, bandUpper: 100 })]
    renderTab()
    expect(screen.getByRole("heading", { name: "Pools · $700.00" })).toBeTruthy()
    expect(screen.getByText("1 position")).toBeTruthy()
    // The band markets are read once the wallet holds an LP.
    expect(state.queryArgs).toContainEqual({})
    const row = rowWith("WETH / USDC")
    // Two lines: the pair, then the pool's kind with its range, so same-pair rows read apart.
    expect(within(row).getByText("v3 · Full range")).toBeTruthy()
    // Max LTV is the band's safe borrow limit, as the Borrow tables read it: its 75% LTV held under its 80% liquidation
    // threshold / 1.10 (72.7%, shown 72%), never the factor / 1.10 of the balance row (68%). One fact per column: no
    // risk premium under it.
    expect(within(row).getByText("72%")).toBeTruthy()
    expect(within(row).queryByText(collateralPremiumLabel(3_500, 4)!)).toBeNull()
    expect(row.textContent).toContain("$700.00")
    // In range with no P/L to read: the P/L column shows "—", never a range badge.
    expect(within(row).queryByText("In range")).toBeNull()
    expect(within(row).getByText("—")).toBeTruthy()
    // The whole row opens its Pledge; no button inside it.
    expect(within(row).queryByRole("button")).toBeNull()
    // The row and its Pledge button open the same Pledge.
    const [rowLink, button] = within(row).getAllByRole("link", { name: /^Pledge/ })
    expect(button!.getAttribute("href")).toBe(rowLink!.getAttribute("href"))
    const pledge = rowLink!.getAttribute("href")!
    expect(pledge).toBe("/borrow/sandbox/collateral/test-full/weth-usdc?action=pledge")
    expect(actionLinkState(pledge)).toEqual({ market: "weth-usdc-full", return: "/portfolio?tab=wallet" })
    // The pledged LP belongs to the Borrow tab.
    expect(screen.queryByText("$900.00")).toBeNull()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(2)
    expect(within(tables[1]!).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Pool",
      "Max LTV",
      "Value",
      "Unrealized P/L",
      "Quick actions",
    ])
  })

  it("reads a Custom band out of range when its pool's tick is outside it, and gives no status without a tick", () => {
    state.balances = [lp({ id: "lp-custom", sourcePositionId: "weth-usdc-custom", assetId: "weth-usdc-custom" })]
    state.bands = [band(), band({ slug: "weth-usdc-custom", marketId: "2", kind: "custom-range", bandLower: 100, bandUpper: 200, poolTick: 300 })]
    renderTab()
    const row = rowWith("WETH / USDC")
    expect(row.textContent).toContain("Custom range")
    expect(within(row).getByText("Out of range")).toBeTruthy()
    cleanup()

    state.bands = [band({ slug: "weth-usdc-custom", marketId: "2", kind: "custom-range", bandLower: 100, bandUpper: 200 })]
    renderTab()
    expect(screen.queryByText("In range")).toBeNull()
    expect(screen.queryByText("Out of range")).toBeNull()
  })

  it("reads a v3/v4 position's status from its own ticks, over a band without a pool tick", () => {
    const custom = band({ slug: "weth-usdc-custom", marketId: "2", kind: "custom-range", bandLower: 100, bandUpper: 200 })
    state.balances = [lp({ id: "lp-custom", sourcePositionId: "weth-usdc-custom", assetId: "weth-usdc-custom", inRange: false })]
    state.bands = [custom]
    renderTab()
    expect(within(rowWith("WETH / USDC")).getByText("Out of range")).toBeTruthy()
    cleanup()

    state.balances = [lp({ id: "lp-custom", sourcePositionId: "weth-usdc-custom", assetId: "weth-usdc-custom", inRange: true })]
    renderTab()
    expect(within(rowWith("WETH / USDC")).queryByText("Out of range")).toBeNull()
    expect(within(rowWith("WETH / USDC")).queryByText("In range")).toBeNull()
  })

  it("heads the Tokens table with its total and count, and lines its figures up on the right", () => {
    state.balances = [usdc, weth]
    renderTab()
    expect(screen.getByRole("heading", { name: "Tokens · $4,300" })).toBeTruthy()
    expect(screen.getByText("{count} tokens".replace("{count}", "2"))).toBeTruthy()
    const table = screen.getAllByRole("table")[0]!
    const headers = within(table).getAllByRole("columnheader")
    expect(headers.map((cell) => cell.textContent)).toEqual(["Asset", "APY", "Balance", "Value", "Unrealized P/L", "Quick actions"])
    // Every figure column and its header end on the right.
    for (const header of headers.slice(1, -1)) expect(header.className).toContain("text-end")
    const wethRow = rowWith("Wrapped Ether")
    // Its price (under the ticker, on hover), its balance with its symbol, and its value with the cents in grey.
    expect(wethRow.textContent).toContain("$2,000.00")
    expect(wethRow.textContent).toContain("2.00 WETH")
    const cents = within(wethRow).getAllByText(".00").map((node) => node.className)
    expect(cents.some((name) => name.includes("text-muted-foreground"))).toBe(true)
  })

  it("shows the first five pools, then the rest in place from View all pools", () => {
    state.balances = Array.from({ length: 7 }, (_, index) =>
      lp({ id: `lp-${index}`, assetId: `pool-${index}`, sourcePositionId: `pool-${index}`, valueUsd: 700 - index }),
    )
    renderTab()
    expect(screen.getAllByTestId("portfolio2-wallet-pool")).toHaveLength(5)
    expect(screen.getByText("{count} positions".replace("{count}", "7"))).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "View all pools" }))
    expect(screen.getAllByTestId("portfolio2-wallet-pool")).toHaveLength(7)
    expect(screen.queryByRole("button", { name: "View all pools" })).toBeNull()
  })
})

describe("wallet tab model", () => {
  const row = (overrides: Partial<DashboardWalletBalanceRow>): DashboardWalletBalanceRow => ({
    id: "row",
    assetId: "usdc",
    symbol: "USDC",
    name: "USD Coin",
    amount: 1,
    valueUsd: 1,
    sourceType: "wallet",
    sourceLabel: "Wallet",
    isLpToken: false,
    isWalletHeld: true,
    swappable: true,
    restrictionReason: null,
    ...overrides,
  })

  it("totals only priced rows, so the balance is the tokens plus the pools", () => {
    const figures = walletTabFigures(
      [row({ valueUsd: 300 }), row({ id: "dead", valueUsd: 50, priceUnavailable: true })],
      [row({ id: "lp", isLpToken: true, valueUsd: 700 })],
    )
    expect(figures).toEqual({ tokensUsd: 300, poolsUsd: 700, balanceUsd: 1_000 })
  })

  it("reads a pool's facts from its market and band, and leaves out what is not reported", () => {
    const lpRow = row({ assetId: "weth-usdc-full", sourcePositionId: "weth-usdc-full", isLpToken: true, ltvPct: 75 })
    expect(walletPoolFacts(lpRow, { markets: { "weth-usdc-full": { display: { venue: "Aerodrome Slipstream" }, listPremiumBps: 120 } }, bands: [band()] })).toEqual({
      marketId: "weth-usdc-full",
      venue: "Aerodrome Slipstream",
      marketName: null,
      feeTier: null,
      range: { kind: "full", lowerPct: 0, upperPct: 0 },
      inRange: true,
      ltvPct: 75,
      liquidationThresholdPct: 80,
      riskPremiumBps: 120,
    })
    expect(walletPoolFacts(lpRow, { bands: [] })).toMatchObject({ venue: null, range: null, inRange: null, riskPremiumBps: null, ltvPct: 75, liquidationThresholdPct: null })
  })
})

// In the Sandbox the engine records each token's value when it enters the wallet: that is the P/L's basis.
describe("Portfolio 2 WalletTab in the Sandbox", () => {
  it("reads each token's recorded value as its cost basis, per unit", () => {
    expect(
      recordedUnitBasis([
        { ...weth, valueUsd: 3_000 },
        { ...weth, id: "more-weth", amount: 1, valueUsd: 1_800 },
        { ...usdc, valueUsd: 0 },
        lp(),
      ]),
    ).toEqual({ weth: 1_600 })
  })

  // A recorded unit price far from the token's live one is a recording error, not a trade: it stays out.
  it("leaves a row recorded far from the token's live price out of its basis", () => {
    const live: Record<string, number> = { WETH: 2_000, USDC: 1 }
    const livePrice = livePriceByAssetId((symbol) => live[symbol.toUpperCase()])
    const rows: UserAssetBalance[] = [
      // 2 WETH bought at $1,800: 10% from the live $2,000, a real move.
      { ...weth, valueUsd: 3_600 },
      // USD booked as tokens ($1 a WETH) and a decimals slip ($2 trillion a WETH).
      { ...weth, id: "usd-as-tokens", amount: 900, valueUsd: 900 },
      { ...weth, id: "decimals-slip", amount: 1, valueUsd: 2_000_000_000_000 },
      { ...usdc, valueUsd: 300 },
    ]
    expect(recordedUnitBasis(rows, livePrice)).toEqual({ weth: 1_800, usdc: 1 })
    // Averaged in, they would have put WETH's basis at $2.2 billion.
    expect(recordedUnitBasis(rows).weth).toBeGreaterThan(2_000_000_000)
    // Only the token's own bad rows leave: a token with none left shows no P/L rather than a wrong one.
    expect(recordedUnitBasis([{ ...weth, amount: 900, valueUsd: 900 }], livePrice)).toEqual({})
  })

  it("shows the wallet's P/L and each token's P/L line from the recorded values", () => {
    state.sandbox = true
    // 2 WETH recorded at $1,500 each, worth $2,000 each now.
    state.balances = [{ ...weth, valueUsd: 3_000 }, { ...usdc, valueUsd: 300 }]
    renderTabWithOverview()
    expect(statText("Unrealized P/L")).toContain("+$1,000")
    const tokens = screen.getAllByTestId("portfolio2-wallet-token")
    // The dollar line with no "+", the arrow and percent under it.
    expect(pnlOf(tokens[0]!)).toEqual({ amount: "$1000.00", change: "▲33.33%" })
  })

  // A Sandbox wallet is funded at the price of the moment it opens: its recorded basis alone reads "$0.00" on every row.
  it("reads the day's real price move from the market series, over the recorded basis", () => {
    state.sandbox = true
    state.balances = [{ ...weth, valueUsd: 4_000 }, { ...usdc, valueUsd: 300 }]
    // WETH rose 2,000 → 2,100 over the day (5%); USDC held its peg.
    state.trends = { weth: [2_000, 2_050, 2_100], usdc: [1, 1] }
    renderTabWithOverview()
    const tokens = screen.getAllByTestId("portfolio2-wallet-token")
    // $4,000 now, $4,000 / 1.05 a day ago.
    expect(pnlOf(tokens[0]!)).toEqual({ amount: "$190.48", change: "▲5.00%" })
    expect(pnlOf(tokens[1]!)).toEqual({ amount: "$0.00", change: "0.00%" })
    expect(statText("Unrealized P/L")).toContain("+$190.48")
  })

  it("shows a chain wallet's P/L line and Unrealized P/L from the same series", () => {
    state.sandbox = false
    state.balances = [weth, usdc]
    state.trends = { weth: [2_100, 2_000] }
    renderTabWithOverview()
    const tokens = screen.getAllByTestId("portfolio2-wallet-token")
    expect(pnlOf(tokens[0]!)).toEqual({ amount: "-$200.00", change: "▼4.76%" })
    // A USD stablecoin with no series and no live quote of its own reads unmoved, as its value is.
    expect(pnlOf(tokens[1]!)).toEqual({ amount: "$0.00", change: "0.00%" })
    expect(statText("Unrealized P/L")).toContain("-$200.00")
  })

  it("draws no P/L line until the series is in, the Overview's figure waiting in its loading frame", () => {
    state.sandbox = true
    state.balances = [{ ...weth, valueUsd: 4_000 }]
    state.trends = undefined
    renderTabWithOverview()
    expect(pnlOf(screen.getAllByTestId("portfolio2-wallet-token")[0]!)).toEqual({ amount: "—", change: null })
    expect(statText("Unrealized P/L")).toBeTruthy()
    expect(statText("Unrealized P/L")).not.toContain("$")
  })

  it("takes each token's unit price back by the day's move", () => {
    const rows = [
      { id: "a", assetId: "WETH", symbol: "WETH", amount: 2, valueUsd: 4_200, isLpToken: false },
      { id: "b", assetId: "lp", symbol: "LP", amount: 1, valueUsd: 10, isLpToken: true },
      { id: "c", assetId: "reth", symbol: "rETH", amount: 1, valueUsd: 2_000, isLpToken: false },
    ] as DashboardWalletBalanceRow[]
    expect(dayStartUnitBasis(rows, { weth: [2_000, 2_100], lp: [1, 2] })).toEqual({ weth: 2_000 })
    expect(dayStartUnitBasis(rows, undefined)).toEqual({})
  })

  it("reads an in-range LP's move under its value, and the wallet's P/L as the sum of every row's line", () => {
    state.sandbox = false
    state.balances = [weth, lp(), lp({ id: "lp-out", assetId: "weth-usdc-out", sourcePositionId: "weth-usdc-out", valueUsd: 500, inRange: false })]
    // WETH rose 5% over the day; USDC held its peg.
    state.trends = { weth: [2_000, 2_100], usdc: [1, 1] }
    renderTabWithOverview()
    // $700 now: $350 of WETH worth $350 / 1.05 a day ago and $350 of USDC, so $16.67 up (2.44%).
    const pool = rowWith("$700.00")
    expect(pnlOf(pool)).toEqual({ amount: "$16.67", change: "▲2.44%" })
    expect(within(pool).queryByText("In range")).toBeNull()
    // An out-of-range LP says so, with no line.
    const out = rowWith("$500.00")
    expect(within(out).getByText("Out of range")).toBeTruthy()
    expect(out.textContent).not.toContain("▲")
    // 2 WETH now $4,000, a day ago $4,000 / 1.05: $190.48 up. With the LP's $16.67: $207.14 (the out-of-range LP has no line and adds nothing).
    const token = screen.getAllByTestId("portfolio2-wallet-token")[0]!
    expect(pnlOf(token)).toEqual({ amount: "$190.48", change: "▲5.00%" })
    const lines = [token, pool].map((row) => Number(pnlOf(row).amount.replace("$", "")))
    const total = Number(/\+\$([\d.,]+)/.exec(statText("Unrealized P/L"))![1]!.replace(/,/g, ""))
    // Each figure rounds to the cent on its own: the sum of the rows' cents is within a cent of the total.
    expect(Math.abs(total - (lines[0]! + lines[1]!))).toBeLessThanOrEqual(0.01)
    expect(total).toBeCloseTo(4_000 - 4_000 / 1.05 + (700 - (350 / 1.05 + 350)), 2)
  })

  it("takes an LP's unit value back by its tokens' moves, by its weights", () => {
    const row = { id: "lp", assetId: "lp", symbol: "LP", amount: 2, valueUsd: 1_000, isLpToken: true } as DashboardWalletBalanceRow
    const trends = { weth: [2_000, 2_100], usdc: [1, 1] }
    expect(lpDayStartUnitBasis(row, "WETH / USDC", trends, true)).toBeCloseTo((250 / 1.05 + 250), 8)
    expect(lpDayStartUnitBasis(row, "80/20 WETH / USDC", trends, null)).toBeCloseTo((400 / 1.05 + 100), 8)
    expect(lpDayStartUnitBasis(row, "WETH / USDC LP", trends, false)).toBeUndefined()
    // GHO is priced at Aave's fixed $1: unmoved. rETH is a live token whose series is out: no line.
    expect(lpDayStartUnitBasis(row, "WETH / GHO", trends, true)).toBeCloseTo(250 / 1.05 + 250, 8)
    expect(lpDayStartUnitBasis(row, "WETH / rETH", trends, true)).toBeUndefined()
  })

  it("reads a token the app prices at a fixed figure as unmoved, and a live one with no series as unknown", () => {
    const trends = { gho: [1.001, 0.998], weth: [2_000, 2_100] }
    expect(dayMovePct(trends, "WETH")).toBeCloseTo(5, 8)
    // Aave's fixed GHO price, even beside its market series; a fixture price (SpaceX); a USD stablecoin with no quote.
    expect(dayMovePct(trends, "GHO")).toBe(0)
    expect(dayMovePct(trends, "SPCXc")).toBe(0)
    expect(dayMovePct(trends, "FRAX")).toBe(0)
    expect(dayMovePct(trends, "rETH")).toBeUndefined()
    expect(dayMovePct(undefined, "FRAX")).toBeUndefined()
  })

  // The Earn tab's "Available to deposit" list moved here: each token Earn takes reads its deposit APY and deposits.
  it("reads each token's Earn APY with its premium, and deposits a token Earn takes, swapping one it does not", () => {
    state.sandbox = false
    state.balances = [weth, usdc]
    state.lendMarkets = {
      "usdc-main": { status: "active", asset: { symbol: "USDC" }, supplyApy: 0.0512, riskPremiumApy: 0.0041 },
      "usdc-low": { status: "active", asset: { symbol: "USDC" }, supplyApy: 0.02 },
      "weth-paused": { status: "paused", asset: { symbol: "WETH" }, supplyApy: 0.03 },
    }
    renderTab()
    const table = screen.getAllByRole("table")[0]!
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(
      expect.arrayContaining(["APY"]),
    )
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent ?? "")
    expect(headers.findIndex((text) => text === "APY")).toBeLessThan(headers.findIndex((text) => text.startsWith("Balance")))
    const [wethRow, usdcRow] = screen.getAllByTestId("portfolio2-wallet-token")
    // USDC: the market paying the most, its rate before the premium, on one line.
    const rate = depositApyFigures({ supplyApy: 0.0512, riskPremiumApy: 0.0041 }, 5.12)
    expect(usdcRow!.textContent).toContain(formatApy(rate.baseApyPct))
    expect(within(usdcRow!).queryByTestId("risk-premium-label")).toBeNull()
    // The whole row deposits it; its button at the row's end swaps it.
    const deposit = within(usdcRow!).getByRole("link", { name: /^Deposit/ })
    expect(deposit.getAttribute("href")).toBe(actionPagePath("lend", "deposit", { market: "usdc-main", return: "/portfolio?tab=wallet" }))
    expect(within(usdcRow!).getByRole("link", { name: "Swap" }).getAttribute("href")).toContain("from=")
    // WETH's only market is paused: no APY, and its row still swaps.
    expect(wethRow!.textContent).toContain("—")
    expect(within(wethRow!).getAllByRole("link", { name: /^Swap/ }).length).toBeGreaterThan(0)
    expect(within(wethRow!).queryByRole("link", { name: /^Deposit/ })).toBeNull()
  })

  // With the APY column in, the Asset column still holds the longest names whole ("Coinbase Staked ETH").
  it("gives the Tokens table's Asset column the room its figures leave", () => {
    const layout = accountTableLayout(["compact", "rate", "metricWide"], { assetTakesSpare: true })
    const assetPx = (Number.parseFloat(layout.widths[0]!) / 100) * layout.minWidth
    expect(assetPx).toBeGreaterThanOrEqual(232)
    expect(layout.minWidth).toBeLessThanOrEqual(ACCOUNT_TABLE_REFERENCE_PX)
    // Shared evenly with the figures, the same columns never give it more.
    const even = accountTableLayout(["compact", "rate", "metricWide"])
    expect((Number.parseFloat(even.widths[0]!) / 100) * even.minWidth).toBeLessThanOrEqual(assetPx)
  })

  // Umbrella stakes live on the Umbrella page, not in the wallet's token list.
  it("leaves a chain wallet's Umbrella stake out of its tokens", () => {
    state.sandbox = false
    state.balances = [usdc]
    state.chainStakes = [
      { id: "11155111:0xstake", symbol: "GHO", amount: 100, inCooldown: true, valueUsd: 99.97, priceUnavailable: false },
    ]
    renderTab()
    const rows = screen.getAllByTestId("portfolio2-wallet-token")
    expect(rows.some((row) => row.textContent?.includes("stkGHO"))).toBe(false)
    expect(screen.queryByRole("link", { name: /^Unstake/ })).toBeNull()
  })

  it("leaves a Sandbox Umbrella stake out of its tokens", () => {
    state.sandbox = true
    state.balances = [usdc]
    state.sandboxSessions = {
      umbrella: { markets: { gho: { symbol: "GHO", priceUsd: 1 } }, positions: { gho: { amount: 500 } } },
    }
    renderTab()
    const rows = screen.getAllByTestId("portfolio2-wallet-token")
    expect(rows.some((row) => row.textContent?.includes("stkGHO"))).toBe(false)
    expect(screen.queryByRole("link", { name: /^Unstake/ })).toBeNull()
  })
})
