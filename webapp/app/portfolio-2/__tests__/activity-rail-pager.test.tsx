import { cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"
import { resetCanonicalPrices, setCanonicalPrices } from "@/app/lib/prices/canonical"

const nav = vi.hoisted(() => ({ push: vi.fn() }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => true,
}))
vi.mock("@/app/lib/activity/receipt-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/activity/receipt-links")>()),
  useActiveChainExplorerBase: () => null,
}))

// P21: the rail's rows are the detail pages' transaction table, with the columns a rail has room for.
describe("Activity rail rows as v4's compact list", () => {
  beforeEach(() => {
    nav.push.mockReset()
    setCanonicalPrices({ USDC: 1, WETH: 3_000, WBTC: 100_000 })
  })
  afterEach(() => {
    cleanup()
    resetCanonicalPrices()
  })

  it("shows each row's token, action, age and amount, an LP row's pair, and opens the receipt", () => {
    const supply: PortfolioActivityRow = {
      id: "sim-usdc",
      txHash: "sim-usdc",
      at: new Date().toISOString(),
      product: "lend",
      kind: "supply",
      status: "confirmed",
      amountUsd: 1_000,
      primaryLabel: "Supplied USDC",
      secondaryLabel: "Lend",
      marketId: "usdc",
    }
    const pledge: PortfolioActivityRow = {
      id: "sim-lp",
      txHash: "sim-lp",
      at: new Date(Date.now() - 60_000).toISOString(),
      product: "pool",
      kind: "pledge",
      status: "confirmed",
      amountUsd: 18_240,
      primaryLabel: "WETH / USDC",
      secondaryLabel: "Pledge",
    }
    // A dear token's amount stays short enough for the rail: three digits at most, the symbol whole (P21).
    const withdraw: PortfolioActivityRow = {
      id: "sim-wbtc",
      txHash: "sim-wbtc",
      at: new Date(Date.now() - 120_000).toISOString(),
      product: "lend",
      kind: "withdraw",
      status: "confirmed",
      amountUsd: 95_590,
      primaryLabel: "Withdrew WBTC",
      secondaryLabel: "Lend",
      marketId: "wbtc",
    }
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[supply, pledge, withdraw]} pageSize={6} />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    // P27: v4's compact rows, with no header row or type column: the action and its token, the age, the amount.
    expect(view.queryAllByRole("columnheader")).toHaveLength(0)
    const [supplyRow, pledgeRow, withdrawRow] = view.getAllByRole("link", { name: /View transaction/ })
    expect(supplyRow).toHaveTextContent("Deposit USDC")
    expect(supplyRow).toHaveTextContent("$1")
    expect(withdrawRow).toHaveTextContent("Withdraw WBTC")
    expect(pledgeRow).toHaveTextContent("Pledge WETH/USDC")
    fireEvent.click(supplyRow!)
    expect(nav.push).toHaveBeenCalledWith(expect.stringContaining("sim-usdc"))
  })
})
