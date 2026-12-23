import type { ReactNode } from "react"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { DashboardWalletTab, resolvePoolRiskPremiumBps } from "@/app/dashboard/dashboard-wallet-tab"
import type { UserAssetBalance } from "@/app/lib/swap-system"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value }),
}))

vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    summary: (value: number) => (Math.abs(value) >= 1000 ? `$${Math.round(value)}` : `$${value.toFixed(2)}`),
    price: (value: number) => `$${value.toFixed(2)}`,
  }),
}))

// Model both an in-flight balance read and a completed empty result.
const balanceRead = vi.hoisted(() => ({ rows: [] as UserAssetBalance[] | undefined }))
const onboarding = vi.hoisted(() => ({
  value: undefined as { sinceMs: number | null; discountBps: number | null } | undefined,
}))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({
  useConvexProductWalletBalances: () => balanceRead.rows,
  refreshWalletBalances: vi.fn(),
  useConvexClaimBasis: () => undefined,
  useConvexWalletOnboardingSummary: () => onboarding.value,
}))

afterEach(() => {
  onboarding.value = undefined
  balanceRead.rows = []
})

function renderWalletTab(node: ReactNode) {
  return render(<DisplayPreferencesProvider>{node}</DisplayPreferencesProvider>)
}

describe("DashboardWalletTab", () => {
  it("waits for a balance read before showing the empty wallet state", () => {
    balanceRead.rows = undefined
    const { rerender, unmount } = renderWalletTab(<DashboardWalletTab walletId="wallet-live" />)
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy()
    expect(screen.queryByText("No wallet balances found.")).toBeNull()

    balanceRead.rows = []
    rerender(<DisplayPreferencesProvider><DashboardWalletTab walletId="wallet-live" /></DisplayPreferencesProvider>)
    expect(screen.getByText("No wallet balances found.")).toBeTruthy()
    // The Pools table has its own empty state.
    expect(screen.getByText("No LP positions in this wallet.")).toBeTruthy()
    unmount()
  })

  it("shows the member's fee discount, and hides the overview tiles that have no figure", () => {
    onboarding.value = { sinceMs: 1_700_000_000_000, discountBps: 2 }
    const { unmount } = renderWalletTab(<DashboardWalletTab walletId="demo-wallet" />)
    expect(screen.getByText("Fee discount")).toBeTruthy()
    expect(screen.getByText("2 bps off")).toBeTruthy()
    expect(screen.getByText("Member since")).toBeTruthy()
    expect(screen.queryByText("Avana Boost")).toBeNull()
    // The header's Wallet Balance card already shows the wallet's value.
    expect(screen.queryByText("Wallet Value")).toBeNull()
    // No cost basis: no P/L tile and no P/L line.
    expect(screen.queryByText("Unrealized P/L")).toBeNull()
    unmount()

    onboarding.value = { sinceMs: null, discountBps: null }
    renderWalletTab(<DashboardWalletTab walletId="demo-wallet" />)
    expect(screen.queryByText("Wallet Overview")).toBeNull()
    expect(screen.queryByText("Fee discount")).toBeNull()
    expect(screen.queryByText("Member since")).toBeNull()
    expect(screen.queryByText("—")).toBeNull()
  })

  it("prefers the hydrated market premium for pools added after the catalog", () => {
    const row = {
      id: "future-pool-row",
      assetId: "future-pool-lp",
      symbol: "FUTURE / WETH",
      name: "FUTURE / WETH LP",
      amount: 1,
      valueUsd: 100,
      sourceType: "borrow_collateral_unpledged" as const,
      sourceLabel: "Borrow collateral",
      isLpToken: true,
      isWalletHeld: false,
      swappable: false,
      restrictionReason: null,
    }

    expect(resolvePoolRiskPremiumBps(row, { "future-pool": { listPremiumBps: 137 } })).toBe(137)
  })

  it("does not show a pool status column or row-level pool action buttons", { timeout: 20_000 }, () => {
    renderWalletTab(<DashboardWalletTab walletId="demo-wallet" />)

    expect(screen.queryByText("Status")).toBeNull()
    expect(screen.queryByText("Fees")).toBeNull()
    expect(screen.queryByText("Unclaimed fees")).toBeNull()
    expect(screen.queryByRole("button", { name: "View" })).toBeNull()
  })

  it("can render live session balances passed by the dashboard", { timeout: 20_000 }, () => {
    renderWalletTab(
      <DashboardWalletTab
        walletId="wallet-live"
        balances={[{ id: "live-usdc", walletId: "wallet-live", assetId: "usdc", amount: 123, sourceType: "wallet" }]}
      />,
    )

    expect(screen.getAllByText("USD Coin").length).toBeGreaterThan(0)
    expect(screen.getAllByText("123.00 USDC").length).toBeGreaterThan(0)
  })

  it(
    "shows returned Lend assets and unpledged Borrow LPs without showing pledged collateral",
    { timeout: 20_000 },
    () => {
      renderWalletTab(
        <DashboardWalletTab
          walletId="wallet-live"
          balances={[
            { id: "free-usdc", walletId: "wallet-live", assetId: "usdc", amount: 300, sourceType: "wallet" },
            {
              id: "available-lp",
              walletId: "wallet-live",
              assetId: "eth-usdc-lp",
              amount: 5.6,
              valueUsd: 700,
              sourceType: "borrow_collateral_unpledged",
              symbol: "ETH / USDC LP",
              isLpToken: true,
            },
            {
              id: "pledged-lp",
              walletId: "wallet-live",
              assetId: "eth-usdc-lp",
              amount: 0.8,
              valueUsd: 100,
              sourceType: "borrow_collateral_pledged",
            },
          ]}
        />,
      )

      // Returned/available product balances are visible; pledged collateral remains on Borrow.
      expect(screen.getAllByText("USD Coin").length).toBeGreaterThan(0)
      expect(screen.getAllByText("ETH / USDC LP").length).toBeGreaterThan(0)
      expect(screen.getAllByText("Borrow collateral").length).toBeGreaterThan(0)
      expect(screen.queryByText("Pledged collateral")).toBeNull()
    },
  )

  it("shows a Lend available balance when no liquid mirror exists", { timeout: 20_000 }, () => {
    renderWalletTab(
      <DashboardWalletTab
        walletId="wallet-live"
        balances={[
          {
            id: "lend-eth",
            walletId: "wallet-live",
            assetId: "eth",
            amount: 2,
            valueUsd: 4_000,
            sourceType: "lend_available",
          },
        ]}
      />,
    )

    expect(screen.getAllByText("Ether").length).toBeGreaterThan(0)
    expect(screen.getAllByText("2.00 ETH").length).toBeGreaterThan(0)
  })
})
