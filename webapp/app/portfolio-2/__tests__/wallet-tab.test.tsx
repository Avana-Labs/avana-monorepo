import type { ReactNode } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { formatMemberSince } from "@/app/dashboard/dashboard-wallet-tab"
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
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"
import { livePriceByAssetId, recordedUnitBasis, walletPoolFacts, walletTabFigures } from "../tabs/wallet-tab-model"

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
  it("waits for the balance read before showing the tab", () => {
    state.balances = undefined
    renderTab()
    expect(screen.getByRole("status")).toBeTruthy()
    expect(screen.queryByTestId("portfolio2-wallet-tab")).toBeNull()
  })

  // The placeholder holds the stats the loaded tab will show (coordinator, 17 Dec): no P/L slot without a cost basis.
  it("draws its placeholder with the stats the loaded tab shows", () => {
    state.balances = undefined
    state.basis = undefined
    const none = renderTab()
    expect(screen.queryByText("Unrealized P/L")).toBeNull()
    for (const label of ["Tokens + LPs", "Fee discount", "Member since"]) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    none.unmount()
    state.basis = { usdc: 0.5 }
    const withBasis = renderTab()
    expect(screen.getByText("Unrealized P/L")).toBeTruthy()
    withBasis.unmount()
    // The Sandbox records a basis for every token, so its placeholder keeps the slot.
    state.basis = undefined
    state.sandbox = true
    renderTab()
    expect(screen.getByText("Unrealized P/L")).toBeTruthy()
  })

  it("shows its stats in one row without the overview heading, and no P/L stat without a cost basis", () => {
    state.balances = [usdc, weth, lp()]
    state.onboarding = { sinceMs: 1_700_000_000_000, discountBps: 2 }
    renderTab()
    expect(screen.queryByText("Wallet Overview")).toBeNull()
    for (const label of ["Tokens + LPs", "Fee discount", "Member since"]) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    // Tokens $300 + $4,000 and the unpledged LP's $700.
    expect(statText("Tokens + LPs")).toBe("Tokens + LPs$5,000")
    // No cost basis recorded: the stat is hidden, never "$0.00" or a bare dash (Josue, 17 Dec).
    expect(screen.queryByText("Unrealized P/L")).toBeNull()
    expect(screen.getByText("2 bps off")).toBeTruthy()
    expect(screen.getByText(formatMemberSince(1_700_000_000_000))).toBeTruthy()
  })

  it("lists tokens ticker first, under a one-line header of their count and value", () => {
    state.balances = [usdc, weth]
    renderTab()
    expect(screen.getByText("2 tokens · $4,300")).toBeTruthy()
    const tokens = screen.getAllByTestId("portfolio2-wallet-token")
    expect(tokens.map((row) => within(row).getAllByText(/^(WETH|USDC)$/)[0].textContent)).toEqual(["WETH", "USDC"])
    expect(within(tokens[0]).getAllByText("Wrapped Ether").length).toBeGreaterThan(0)
    expect(within(tokens[1]).getAllByText("USD Coin").length).toBeGreaterThan(0)
    expect(within(tokens[1]).getByText("300.00")).toBeTruthy()
    // The full table's Swap button, and the row's own link, which stands in for it below xl (M1, P32).
    const swaps = [
      ...within(tokens[1]).getAllByRole("link", { name: "Swap" }),
      within(tokens[1]).getByRole("link", { name: "Swap USDC" }),
    ]
    expect(swaps).toHaveLength(2)
    for (const swap of swaps) expect(swap.getAttribute("href")).toBe("/swap?from=usdc")
  })

  // M1: below sm the token table keeps the Asset and the value, right-aligned with the amount under it; Balance comes
  // back from sm; the # and Swap columns show only in the full table (xl), and below it the row's tap opens Swap (P32).
  // C49 (Josue 7 Dec 2026): a phone row is #, the asset and one figure its header's menu picks, the value first.
  it("fits its tokens to a phone: #, the asset, then the value, the menu switching to the balance", () => {
    state.balances = [usdc]
    state.basis = { usdc: 0.5 }
    renderTab()
    const table = screen.getByRole("table")
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.className)
    expect(headers).toHaveLength(5)
    expect(headers[0]).toContain("sm:max-xl:hidden")
    expect(headers[1]).not.toMatch(/max-(sm|xl):hidden/)
    expect(headers[2]).toContain("max-sm:hidden")
    expect(headers[3]).toContain("max-sm:text-right")
    expect(headers[3]).not.toMatch(/max-(sm|xl):hidden/)
    expect(headers[4]).toContain("max-xl:hidden")
    // The hidden columns' <col>s go with them, and the table drops its min width: it never scrolls inside itself.
    expect(table.className).toContain("max-sm:[&_col:nth-child(3)]:hidden")
    expect(table.className).toContain("max-xl:[&_col:last-child]:hidden")
    expect(table.className.split(/\s+/)).toContain("!min-w-0")
    const token = screen.getByTestId("portfolio2-wallet-token")
    expect(within(token).queryByText("300 USDC")).toBeNull()
    expect(within(token).getByText(/100\.00%/).className).toContain("max-sm:hidden")
    // P32: one Swap button, in the full table's last column; the row's own link opens Swap at every width.
    const swaps = within(token).getAllByRole("link", { name: "Swap" })
    expect(swaps).toHaveLength(1)
    expect(swaps[0]?.closest("td")?.className).toContain("max-xl:hidden")
    expect(within(token).getByRole("link", { name: "Swap USDC" }).getAttribute("href")).toBe("/swap?from=usdc")
    // The phone header is the figure menu: Value first, then Balance for every row.
    const trigger = within(table).getAllByRole("columnheader")[3]!.querySelector("[data-testid=phone-figure-menu]")!
    expect(trigger.textContent).toBe("Value")
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["Balance", "Value"])
    pickFromMenu(trigger, "Balance")
    const cells = Array.from(screen.getByTestId("portfolio2-wallet-token").children)
    expect(cells[2]!.className).not.toContain("max-sm:hidden")
    expect(cells[3]!.className).toContain("max-sm:hidden")
  })

  // DS1: the token table takes every table's size (the Loop table's): 66px rows, 15px text over 13px captions, h-7
  // 13px row buttons.
  it("draws its tokens at the shared table size", () => {
    state.balances = [usdc]
    state.basis = { usdc: 0.5 }
    renderTab()
    const token = screen.getByTestId("portfolio2-wallet-token")
    expect(token.className).toContain("h-[66px]")
    // The name big, the ticker under it (Josue: name over ticker, as on Earn).
    const name = within(token).getByText("USD Coin")
    expect(name.closest("[class*='text-[15px]']")).toBeTruthy()
    expect(within(token).getAllByText("USDC").length).toBeGreaterThan(0)
    expect(within(token).getByText("300.00").parentElement!.className).toContain("text-[15px]")
    const value = within(token).getByText("$300.00")
    expect(value.className).toContain("text-[15px]")
    expect(within(token).getByText(/100\.00%/).className).toContain("text-[13px]")
    const swap = within(token)
      .getAllByRole("link", { name: "Swap" })
      .find((link) => link.className.includes("h-7"))
    expect(swap?.className).toContain("text-[13px]")
  })

  it("says 1 token for a single token", () => {
    state.balances = [usdc]
    renderTab()
    expect(screen.getByText("1 token · $300.00")).toBeTruthy()
  })

  it("shows each token's P/L under its value, and the wallet's in the stat, when a cost basis exists", () => {
    state.balances = [usdc]
    state.basis = { usdc: 0.5 }
    renderTab()
    const token = screen.getByTestId("portfolio2-wallet-token")
    expect(token.textContent).toContain("$300.00")
    expect(token.textContent).toContain("+$150.00 · 100.00%")
    const stat = screen.getByText("+$150.00")
    expect(stat.className).toContain("text-success")
  })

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
    expect(within(row).getByText("75%")).toBeTruthy()
    expect(within(row).getByText("0.35%")).toBeTruthy()
    expect(within(row).getByText("$700.00")).toBeTruthy()
    expect(within(row).getByText("In range")).toBeTruthy()
    expect(within(row).getByRole("link", { name: "Pledge" }).getAttribute("href")).toBe(
      "/actions/borrow/supply?market=weth-usdc-full&return=%2Fportfolio%3Ftab%3Dwallet",
    )
    // The pledged LP belongs to the Borrow tab.
    expect(screen.queryByText("$900.00")).toBeNull()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(2)
    // The LP table: no # column.
    expect(within(tables[1]!).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Pool",
      "LTV",
      "Risk premium",
      "Value",
      "Quick actions",
    ])
  })

  // lp-row-final: the pool's two lines whole on one line each; below md the row stacks as a card whose tap opens
  // Pledge, its button giving way.
  it("draws its pools' two lines whole, and stacks them as cards on a phone", () => {
    state.balances = [usdc, lp()]
    state.markets = { "weth-usdc-full": { display: { venue: "Uniswap V3" }, listPremiumBps: 35 } }
    state.bands = [band()]
    renderTab()
    const table = screen.getAllByRole("table")[1]!
    expect(table.className.split(/\s+/)).toContain("max-md:block")
    const row = rowWith("WETH / USDC")
    expect(row.className).toContain("h-[66px]")
    expect(row.className).toContain("max-md:flex")
    const pair = within(row).getByText("WETH / USDC")
    expect(pair.className).toContain("text-[15px]")
    // One line: where the rail leaves too little room it ends in an ellipsis, never under the next column.
    expect(pair.className).toContain("truncate")
    expect(within(row).getByText("v3 · Full range").parentElement!.className).toContain("text-[13px]")
    const pledge = within(row).getByRole("link", { name: "Pledge" })
    expect(pledge.className).toContain("h-7")
    expect(pledge.closest("td")?.className).toContain("max-md:hidden")
    expect(within(row).getByRole("link", { name: "Pledge WETH / USDC LP" }).getAttribute("href")).toBe(
      pledge.getAttribute("href"),
    )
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

  it("asks for support for an LP no market accepts, instead of offering to pledge it", () => {
    state.balances = [
      lp({
        id: "nft-7",
        assetId: "lp:1:0xnpm:7",
        amount: 0,
        valueUsd: 0,
        ltvPct: undefined,
        sourcePositionId: undefined,
        unsupportedLp: { chainId: 1, venue: "uniswap-v3", pool: "0xpool" },
      }),
    ]
    renderTab()
    const row = rowWith("WETH / USDC")
    expect(within(row).getByText("Not supported yet")).toBeTruthy()
    expect(within(row).getByRole("link", { name: "Request support" }).getAttribute("href")).toMatch(/^\/support-center\?message=/)
    expect(within(row).queryByRole("link", { name: "Pledge" })).toBeNull()
  })

  it("skips the band read and shows both empty states for an empty wallet", () => {
    state.balances = []
    renderTab()
    expect(screen.getByText("No wallet balances found.")).toBeTruthy()
    expect(screen.getByText("No LP positions in this wallet.")).toBeTruthy()
    expect(state.queryArgs.every((args) => args === "skip")).toBe(true)
  })

  // Audit 22 Dec: before the Sandbox's engine answered, its wallet read empty and the tab read "$0.00 · 0 tokens · No
  // wallet balances found"; then seed-priced figures. While the page's figures are pending it shows its loading frame.
  it("shows the loading frame, never an empty wallet, while the page's figures are pending", () => {
    state.balances = []
    renderTab(<WalletTab walletId={WALLET} pending />)
    expect(screen.queryByText("No wallet balances found.")).toBeNull()
    expect(screen.queryByText("$0.00")).toBeNull()
    expect(screen.getByText("Tokens + LPs")).toBeTruthy()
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
      riskPremiumBps: 120,
    })
    expect(walletPoolFacts(lpRow, { bands: [] })).toMatchObject({ venue: null, range: null, inRange: null, riskPremiumBps: null })
  })
})

// C2, C4: in the Sandbox the engine records each token's value when it enters the wallet: that is the P/L's basis.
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

  // M30: a recorded unit price far from the token's live one is a recording error, not a trade: it stays out.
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

  // Josue, 22 Dec: Umbrella stakes live on the Umbrella page, not in the wallet's token list.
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
