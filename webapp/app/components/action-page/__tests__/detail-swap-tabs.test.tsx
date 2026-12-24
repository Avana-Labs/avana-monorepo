import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { swapAssetIdForSymbol, swapPrefill } from "@/app/components/action-page/sidebar-swap-action"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/action-page/sidebar-swap-action", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/action-page/sidebar-swap-action")>()),
  SidebarSwapAction: ({ symbols, returnHref }: { symbols: readonly (string | undefined)[]; returnHref: string }) => (
    <div data-testid="swap-action" data-symbols={symbols.join(",")} data-return={returnHref} />
  ),
}))
vi.mock("@/app/components/action-page/responsive-loop-action", () => ({
  ResponsiveLoopAction: ({ kind }: { kind: string }) => <div data-testid={`loop-${kind}`} />,
}))
vi.mock("@/app/components/action-page/responsive-lend-action", () => ({
  ResponsiveLendAction: ({ kind }: { kind: string }) => <div data-testid={`lend-${kind}`} />,
}))
vi.mock("@/app/components/action-page/responsive-borrow-action", () => ({
  ResponsiveBorrowAction: ({ kind }: { kind: string }) => <div data-testid={`borrow-${kind}`} />,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useBorrowSessionContextOptional: () => null,
  useOptionalAvanaSessions: () => null,
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ authedWallet: null, isSignedIn: false }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({ useCurrency: () => ({ compact: (v: number) => `$${v}`, exact: (v: number) => `$${v}` }) }))

import { MarketSidebar } from "@/app/loop/_detail/sidebars/MarketSidebar"
import { LendSidebar } from "@/app/earn/_detail/sidebars/LendSidebar"
import { PoolBorrowSidebar } from "@/app/borrow/_detail/sidebars/PoolBorrowSidebar"
import { AssetTokenSidebar } from "@/app/borrow/_detail/sidebars/AssetTokenSidebar"

afterEach(() => cleanup())

const tabLabels = () => screen.getAllByRole("tab").map((tab) => tab.textContent)

/** The panel under the tab row holds the tab's action and nothing else (no card or link under it). */
function expectActionAlone(testId: string) {
  const action = screen.getByTestId(testId)
  expect(action.parentElement?.children).toHaveLength(1)
}

const loopDetail = {
  id: "uni-v4-stable-usdc-usdt",
  hero: { name: "USDC / USDT" },
  market: { id: "uni-v4-stable-usdc-usdt", token0: { symbol: "USDC" }, token1: { symbol: "USDT" } },
} as never

const lendDetail = {
  id: "chain-31337-core-gho",
  hero: { name: "GHO" },
  row: { marketId: "chain-31337-core-gho", asset: { symbol: "GHO" } },
} as never

const poolDetail = {
  id: "uni-v3-bluechip-weth-usdc",
  hero: {
    name: "WETH / USDC",
    venue: "Uniswap v3",
    visuals: [
      { symbol: "WETH", shortLabel: "WE", bgClass: "", textClass: "" },
      { symbol: "USDC", shortLabel: "US", bgClass: "", textClass: "" },
    ],
  },
  row: { ltv: 0.85, aprMin: 0.1, aprMax: 0.2 },
} as never

describe("detail pages: Swap is a tab, the action stays alone", () => {
  it("Loop: Loop | Deleverage | Close | Swap, the Swap tab prefilled with the pair", async () => {
    render(<MarketSidebar detail={loopDetail} />)
    expect(tabLabels()).toEqual(["Loop", "Deleverage", "Close", "Swap"])
    expectActionAlone("loop-loop")

    fireEvent.click(screen.getByRole("tab", { name: "Swap" }))
    const swap = await screen.findByTestId("swap-action")
    expect(swap).toHaveAttribute("data-symbols", "USDC,USDT")
    expect(swap).toHaveAttribute("data-return", "/loop/markets/uni-v4-stable-usdc-usdt")
    expectActionAlone("swap-action")
  })

  it("Lend: Deposit | Withdraw | Swap, the Swap tab buying the market's asset", async () => {
    render(<LendSidebar detail={lendDetail} />)
    expect(tabLabels()).toEqual(["Deposit", "Withdraw", "Swap"])
    expectActionAlone("lend-deposit")

    fireEvent.click(screen.getByRole("tab", { name: "Swap" }))
    expect(await screen.findByTestId("swap-action")).toHaveAttribute("data-symbols", "GHO")
    expectActionAlone("swap-action")
  })

  // B11 (Josue, 8 Dec 2026): four one-word tabs, no Swap tab on a pool.
  it("Borrow pool: Pledge | Remove | Increase | Collect, with no Swap tab", () => {
    render(<PoolBorrowSidebar detail={poolDetail} />)
    expect(tabLabels()).toEqual(["Pledge", "Remove", "Increase", "Collect"])
    expectActionAlone("borrow-supply")
  })

  // Empty-states spec, decision 9 (Josue, 2 Dec 2026): the Borrow asset panel gets the same Swap tab.
  it("Borrow asset: Borrow | Repay | Swap, the Swap tab buying the asset", async () => {
    render(<AssetTokenSidebar detail={{ id: "usdc", hero: { symbol: "USDC" }, row: { id: "usdc", marketIds: [] } } as never} />)
    expect(tabLabels()).toEqual(["Borrow", "Repay", "Swap"])

    fireEvent.click(screen.getByRole("tab", { name: "Swap" }))
    expect(await screen.findByTestId("swap-action")).toHaveAttribute("data-symbols", "USDC")
    expectActionAlone("swap-action")
  })
})

describe("Swap tab prefill", () => {
  it("sells a pair's first token for the second", () => {
    expect(swapPrefill(["USDC", "USDT"])).toEqual({ from: "usdc", to: "usdt" })
    expect(swapPrefill(["WETH", "USDC"])).toEqual({ from: "weth", to: "usdc" })
  })

  it("buys a single asset, and leaves a token the Swap form does not trade to its default", () => {
    expect(swapPrefill(["GHO"])).toEqual({ to: "gho" })
    // cbBTC trades since R2#15 (23 Dec: every borrowable token is on the Buy list); a token it never lists (PEPE) still does not.
    expect(swapPrefill(["cbBTC"])).toEqual({ to: "cbbtc" })
    expect(swapPrefill(["PEPE"])).toEqual({})
    expect(swapPrefill(["PEPE", "USDC"])).toEqual({ to: "usdc" })
    expect(swapAssetIdForSymbol("ETH-USDC-LP")).toBeUndefined()
  })
})

describe("Swap tab bundle", () => {
  // Imported directly, the Swap page's form added about 200 KiB gzip to every Lend, Borrow and Loop market page.
  it("loads the Swap form only when the tab opens", () => {
    for (const file of [
      "app/loop/_detail/sidebars/MarketSidebar.tsx",
      "app/earn/_detail/sidebars/LendSidebar.tsx",
      "app/borrow/_detail/sidebars/AssetTokenSidebar.tsx",
    ]) {
      const source = readFileSync(resolve(__dirname, "../../../..", file), "utf8")
      expect(source, file).not.toMatch(/from "@\/app\/components\/action-page\/sidebar-swap-action"/)
      expect(source, file).not.toMatch(/from "@\/app\/swap\/swap-page-client"/)
      expect(source, file).toMatch(/lazy-sidebar-swap-action/)
    }
  })

  // C16 (Josue, 3 Dec 2026): full-page actions have no Swap tab, so their client loads no Swap form at all.
  it("keeps every Swap form out of the full-page actions' client", () => {
    const source = readFileSync(resolve(__dirname, "../../../..", "app/components/action-page/action-page-client.tsx"), "utf8")
    expect(source).not.toMatch(/swap-action|swap-page-client/)
  })
})
