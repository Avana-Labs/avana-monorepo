import type { ReactNode } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"

const state = vi.hoisted(() => ({
  balances: [] as unknown[] | undefined,
  basis: undefined as Record<string, number> | undefined,
  onboarding: undefined as { sinceMs: number | null; discountBps: number | null } | undefined,
  markets: {} as Record<string, unknown>,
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
  }),
}))
vi.mock("@/app/lib/prices/token-prices-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/prices/token-prices-context")>()
  const prices: Record<string, number> = { USDC: 1, WETH: 2_000 }
  return { ...actual, useCanonicalPriceFor: () => (symbol: string) => prices[symbol.toUpperCase()] }
})
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({
  useConvexProductWalletBalances: () => state.balances,
  refreshWalletBalances: vi.fn(),
  useConvexClaimBasis: () => state.basis,
  useConvexWalletOnboardingSummary: () => state.onboarding,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()
  return { ...actual, useBorrowSessionContextOptional: () => ({ state: { markets: state.markets } }) }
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
import { livePriceByAssetId, recordedUnitBasis, walletPoolFacts, walletTabFigures } from "../tabs/wallet-tab-model"
import { actionLinkState } from "@/app/lib/action-system/action-links"
import { installMarketAddresses } from "@/app/lib/market-address/book"

// The pool the Pledge link names, so its address carries the pool's name.
installMarketAddresses([{ kind: "pool", id: "weth-usdc-full", path: "/borrow/sandbox/collateral/test-full/weth-usdc" }])

const WALLET = "wallet-live"

afterEach(() => {
  cleanup()
  state.balances = []
  state.basis = undefined
  state.onboarding = undefined
  state.markets = {}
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

/** The table row that holds `text`. */
function rowWith(text: string) {
  return screen.getAllByText(text)[0].closest("tr") as HTMLElement
}

/** The stat whose label is `label`: its label over its value. */
function statText(label: string) {
  return screen.getByText(label).parentElement?.textContent ?? ""
}

describe("Portfolio 2 WalletTab", () => {

  it("lists unpledged LPs only, each with its range, LTV, risk premium, range status and Pledge", () => {
    state.balances = [usdc, lp(), lp({ id: "lp-pledged", amount: 1, valueUsd: 900, sourceType: "borrow_collateral_pledged" })]
    state.markets = { "weth-usdc-full": { display: { venue: "Uniswap V3" }, listPremiumBps: 35 } }
    state.bands = [band(), band({ slug: "weth-usdc-custom", marketId: "2", kind: "custom-range", bandLower: -100, bandUpper: 100 })]
    renderTab()
    expect(screen.getByText("Unpledged LP · $700.00")).toBeTruthy()
    // The band markets are read once the wallet holds an LP.
    expect(state.queryArgs).toContainEqual({})
    const row = rowWith("WETH / USDC")
    // Two lines (lp-row-final): the pair, then the venue's logo and the pool's kind with its range, so same-pair rows
    // read apart.
    const asset = within(row).getByTestId("portfolio2-lp-asset")
    expect(within(asset).getByText("v3 · Full range")).toBeTruthy()
    expect(within(asset).getByTestId("portfolio2-venue-icon").getAttribute("src")).toContain("uni")
    // Max LTV is the band's safe borrow limit, as the Borrow tables read it: its 75% LTV held under its 80% liquidation
    // threshold / 1.10 (72.7%, shown 72%), never the factor / 1.10 of the balance row (68%). The premium is named.
    expect(within(row).getByText("72%")).toBeTruthy()
    expect(within(row).getByText("Premium 0.35%")).toBeTruthy()
    expect(within(row).getByText("$700.00")).toBeTruthy()
    expect(within(row).getByText("In range")).toBeTruthy()
    const pledge = within(row).getByRole("link", { name: "Pledge" }).getAttribute("href")!
    expect(pledge).toBe("/borrow/sandbox/collateral/test-full/weth-usdc?action=pledge")
    expect(actionLinkState(pledge)).toEqual({ market: "weth-usdc-full", return: "/portfolio?tab=wallet" })
    // The pledged LP belongs to the Borrow tab.
    expect(screen.queryByText("$900.00")).toBeNull()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(2)
    // The LP table numbers its rows as every table does, and reads the premium under the LTV.
    expect(within(tables[1]!).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "#",
      "Pool",
      "LTV / Risk",
      "Value",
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
    expect(within(rowWith("WETH / USDC")).getByText("In range")).toBeTruthy()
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
    renderTab()
    expect(statText("Unrealized P/L")).toContain("+$1,000")
    const tokens = screen.getAllByTestId("portfolio2-wallet-token")
    expect(tokens[0].textContent).toContain("▲ +$1000.00 · 33.33%")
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
