import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"

const state = vi.hoisted(() => ({
  balances: [] as unknown[],
  phone: false,
  router: { bfcacheId: undefined as string | undefined, push: () => undefined, prefetch: () => undefined },
}))

vi.mock("next/navigation", () => ({
  useRouter: () => state.router,
  usePathname: () => "/portfolio",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    summary: (value: number) => `$${value.toFixed(2)}`,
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
  useConvexClaimBasis: () => undefined,
  useConvexWalletOnboardingSummary: () => undefined,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()
  return { ...actual, useBorrowSessionContextOptional: () => ({ state: { markets: {} } }) }
})
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/umbrella/use-umbrella-stakes", () => ({
  useUmbrellaStakes: () => ({ rows: [], totalUsd: 0, loaded: true }),
}))
vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: () => [],
}))
vi.mock("../tabs/phone-list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tabs/phone-list")>()),
  useIsPhone: () => state.phone,
}))

import { LIST_ROW_PX, walletRowsOnFirstScreen } from "../first-screen-layout"
import { WalletTab } from "../tabs/wallet-tab"

const WALLET = "wallet-live"
const POOLS = 30
const tokens: UserAssetBalance[] = [
  { id: "free-usdc", walletId: WALLET, assetId: "usdc", amount: 300, sourceType: "wallet" },
  { id: "free-weth", walletId: WALLET, assetId: "weth", amount: 2, sourceType: "wallet" },
]
const pools: UserAssetBalance[] = Array.from({ length: POOLS }, (_, index) => ({
  id: `lp-${index}`,
  walletId: WALLET,
  assetId: `weth-usdc-${index}`,
  amount: 1,
  valueUsd: 100 + index,
  symbol: "WETH-USDC",
  name: "WETH / USDC",
  isLpToken: true,
  ltvPct: 75,
  sourceType: "borrow_collateral_unpledged",
  sourcePositionId: `weth-usdc-${index}`,
}))

let frames: (() => void)[] = []
/** The frame under way is painted, and what waited for it runs. */
const paint = () =>
  act(() => {
    for (const frame of frames.splice(0)) frame()
    vi.runOnlyPendingTimers()
  })
const tokenRows = () => screen.queryAllByTestId("portfolio2-wallet-token").length
const poolRows = () => screen.queryAllByTestId("portfolio2-wallet-pool").length
/** The room held for the rows still to come, in px. */
const heldPx = () =>
  screen
    .queryAllByTestId("portfolio2-rows-to-come")
    .map((row) => parseFloat(((row.firstElementChild as HTMLElement | null) ?? row).style.height || row.style.height))

function setWindow(width: number, height: number, scrolled = 0) {
  vi.stubGlobal("innerWidth", width)
  vi.stubGlobal("innerHeight", height)
  vi.stubGlobal("scrollY", scrolled)
}

const renderTab = (pageOpening = true) =>
  render(
    <DisplayPreferencesProvider>
      <WalletTab walletId={WALLET} pageOpening={pageOpening} />
    </DisplayPreferencesProvider>,
  )

beforeEach(() => {
  frames = []
  vi.useFakeTimers()
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run))
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void (frames[id - 1] = () => undefined))
  state.balances = [...tokens, ...pools]
  state.phone = false
  state.router.bfcacheId = "_b_4_"
  window.history.replaceState(null, "", "/portfolio")
  // A press ends a back/forward move left by an earlier test.
  window.dispatchEvent(new Event("pointerdown"))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the rows the window shows", () => {
  it("counts the token rows above the window's bottom, and no pool row when the pools start below it", () => {
    setWindow(1440, 900)
    expect(walletRowsOnFirstScreen(18, 0)).toEqual({ tokens: 6, pools: 0 })
    // A tall window reaches the pools too.
    setWindow(1440, 2200)
    expect(walletRowsOnFirstScreen(18, 0).pools).toBeGreaterThan(0)
  })

  it("draws one token row on a phone, whose hero fills the first screen", () => {
    setWindow(375, 812)
    expect(walletRowsOnFirstScreen(18, 0)).toEqual({ tokens: 1, pools: 0 })
  })

  it("counts from where the page is scrolled to when the tab is drawn on an open page", () => {
    setWindow(1440, 900)
    expect(walletRowsOnFirstScreen(18, 1_800).pools).toBeGreaterThan(0)
  })
})

describe("the Wallet tab on a page opened by a click", () => {
  it("draws the first screen's rows with the rest's room held, then every row", () => {
    setWindow(1440, 900)
    renderTab()
    // Two tokens leave the window's last 58px to the pools: the two rows that reach it.
    expect(tokenRows()).toBe(2)
    expect(poolRows()).toBe(2)
    // The table and its heading are there from the first frame; only the rows follow.
    expect(screen.getByText("Pools")).toBeTruthy()
    expect(screen.getByTestId("portfolio2-lp-table")).toBeTruthy()
    expect(heldPx()).toEqual([(POOLS - 2) * LIST_ROW_PX])
    expect(screen.getByTestId("portfolio2-rows-to-come")).toHaveAttribute("aria-hidden", "true")
    paint()
    expect(tokenRows()).toBe(2)
    expect(poolRows()).toBe(POOLS)
    expect(heldPx()).toEqual([])
    // Each row keeps its number.
    expect(screen.getAllByTestId("portfolio2-wallet-pool").at(-1)!.textContent).toContain(String(POOLS))
  })

  it("holds the room of the token rows below a short window too", () => {
    setWindow(1440, 500)
    renderTab()
    expect(tokenRows()).toBe(1)
    expect(heldPx()).toEqual([LIST_ROW_PX, POOLS * LIST_ROW_PX])
    paint()
    expect(tokenRows()).toBe(2)
    expect(poolRows()).toBe(POOLS)
  })

  it("does the same for a phone's list", () => {
    state.phone = true
    setWindow(375, 812)
    renderTab()
    expect(poolRows()).toBe(0)
    expect(screen.getByTestId("portfolio2-phone-list")).toBeTruthy()
    expect(heldPx()).toContain(POOLS * LIST_ROW_PX)
    paint()
    expect(poolRows()).toBe(POOLS)
    expect(heldPx()).toEqual([])
  })

  it("draws the rows under the fold at once when the tab opens on a page scrolled down to them", () => {
    setWindow(1440, 900, 1_800)
    renderTab(false)
    expect(poolRows()).toBeGreaterThan(0)
    paint()
    expect(poolRows()).toBe(POOLS)
  })
})

describe("the Wallet tab on a page the server sent", () => {
  it("is whole at once", () => {
    state.router.bfcacheId = "_b_0_"
    setWindow(1440, 900)
    renderTab()
    expect(tokenRows()).toBe(2)
    expect(poolRows()).toBe(POOLS)
    expect(heldPx()).toEqual([])
  })
})
