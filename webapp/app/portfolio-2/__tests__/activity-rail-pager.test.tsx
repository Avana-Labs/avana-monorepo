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

// The rail's rows are the detail pages' transaction table, with the columns a rail has room for.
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
    // A dear token's amount stays short enough for the rail: three digits at most, the symbol whole.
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
    // v4's compact rows, with no header row or type column: the action and its token, the age, the amount.
    expect(view.queryAllByRole("columnheader")).toHaveLength(0)
    const [supplyRow, pledgeRow, withdrawRow] = view.getAllByRole("link", { name: /View transaction/ })
    expect(supplyRow).toHaveTextContent("Deposit USDC")
    expect(supplyRow).toHaveTextContent("$1")
    expect(withdrawRow).toHaveTextContent("Withdraw WBTC")
    expect(pledgeRow).toHaveTextContent("Pledge WETH / USDC LP")
    fireEvent.click(supplyRow!)
    expect(nav.push).toHaveBeenCalledWith(expect.stringContaining("sim-usdc"))
  })

  // Portfolio's rail from lg: the action in a muted line over the value and what it acted on; six rows stay for a phone's
  // pager, the sixth hidden from lg; the feed's size reaches the rail for its count.
  it("leads each row with its action over its value and name, and reports the feed's size", () => {
    const rows: PortfolioActivityRow[] = Array.from({ length: 7 }, (_, index) => ({
      id: `sim-lp-${index}`,
      txHash: `sim-lp-${index}`,
      at: new Date(Date.now() - index * 60_000).toISOString(),
      product: "pool",
      kind: "pledge",
      status: "confirmed",
      amountUsd: 20_050,
      primaryLabel: "WETH / GHO",
      secondaryLabel: "Pledge",
    }))
    const onFeedRows = vi.fn()
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={rows} pageSize={6} pager="plain" leadWithAction onFeedRows={onFeedRows} />
      </DisplayPreferencesProvider>,
    )
    const leads = within(container).getAllByTestId("activity-row-lead")
    expect(leads).toHaveLength(6)
    expect(leads[0]!.children[0]).toHaveTextContent("Pledge")
    expect(leads[0]!.children[1]).toHaveTextContent("$20.05K · WETH / GHO LP")
    expect(container.querySelector("ul[aria-label]")?.className).toContain("lg:[&>li:nth-child(n+6)]:hidden")
    expect(onFeedRows).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ id: "sim-lp-0" })]), false)
    expect(onFeedRows.mock.lastCall?.[0]).toHaveLength(7)
  })
})
