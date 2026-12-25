
import { cleanup } from "@testing-library/react"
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

afterEach(() => cleanup())

describe("Swap tab prefill", () => {
  it("sells a pair's first token for the second", () => {
    expect(swapPrefill(["USDC", "USDT"])).toEqual({ from: "usdc", to: "usdt" })
    expect(swapPrefill(["WETH", "USDC"])).toEqual({ from: "weth", to: "usdc" })
  })

  it("buys a single asset, and leaves a token the Swap form does not trade to its default", () => {
    expect(swapPrefill(["GHO"])).toEqual({ to: "gho" })
    // cbBTC trades (every borrowable token is on the Buy list); a token it never lists (PEPE) still does not.
    expect(swapPrefill(["cbBTC"])).toEqual({ to: "cbbtc" })
    expect(swapPrefill(["PEPE"])).toEqual({})
    expect(swapPrefill(["PEPE", "USDC"])).toEqual({ to: "usdc" })
    expect(swapAssetIdForSymbol("ETH-USDC-LP")).toBeUndefined()
  })
})
