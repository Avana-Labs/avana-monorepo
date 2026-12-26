import type { ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"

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
      state.chainStakes ? { rows: state.chainStakes, totalUsd: state.chainStakes.reduce((sum, row) => sum + row.valueUsd, 0), loaded: true } : actual.useUmbrellaStakes(),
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

describe("Wallet tab names the Umbrella stake", () => {
  it("lists a chain wallet's stake as one Umbrella line, never as token rows", () => {
    state.balances = [usdc]
    state.chainStakes = [
      { id: "11155111:0xstake", symbol: "USDC", amount: 247.5, inCooldown: false, valueUsd: 247.48, priceUnavailable: false },
    ]
    renderTab()
    const line = screen.getByTestId("portfolio2-wallet-umbrella")
    expect(line.textContent).toContain("Umbrella")
    expect(line.textContent).toContain("Staked · $247.48")
    expect(screen.getAllByTestId("portfolio2-wallet-token").some((row) => row.textContent?.includes("stkUSDC"))).toBe(false)
    expect(screen.queryByRole("link", { name: /^Unstake/ })).toBeNull()
  })

  it("shows a Sandbox stake the same way", () => {
    state.sandbox = true
    state.balances = [usdc]
    state.sandboxSessions = {
      umbrella: { markets: { gho: { symbol: "GHO", priceUsd: 1 } }, positions: { gho: { amount: 500 } } },
    }
    renderTab()
    expect(screen.getByTestId("portfolio2-wallet-umbrella").textContent).toContain("Staked")
  })

  it("adds no line for a wallet with no stake", () => {
    state.balances = [usdc]
    state.chainStakes = []
    renderTab()
    expect(screen.queryByTestId("portfolio2-wallet-umbrella")).toBeNull()
  })
})
