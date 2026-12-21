import { readFileSync } from "node:fs"
import { resolve } from "node:path"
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

// One kind per row, so the rail's table rows read by their type.
const KINDS = [
  "supply",
  "withdraw",
  "borrow",
  "repay",
  "stake",
  "unstake",
  "swap",
  "loop",
  "deleverage",
  "close",
  "open",
  "reduce",
  "interest",
  "rebalance",
] as const
const TYPE_LABELS = ["Supply", "Withdraw", "Borrow", "Repay", "Stake", "Unstake", "Swap", "Loop", "Deleverage", "Close", "Open", "Reduce", "Interest", "Rebalance"]

function rows(count: number): PortfolioActivityRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `sim-${index}`,
    txHash: `sim-${index}`,
    at: new Date(Date.UTC(2026, 5, 19, 12, 0, 59 - index)).toISOString(),
    product: "lend",
    kind: KINDS[index % KINDS.length]!,
    status: "confirmed",
    amountUsd: 1_000,
    primaryLabel: `Row ${index}`,
    secondaryLabel: "0.4 ETH",
  }))
}

function renderFeed(count: number, pageSize?: number) {
  const { container } = render(
    <DisplayPreferencesProvider>
      <RecentActivity rows={rows(count)} pageSize={pageSize} />
    </DisplayPreferencesProvider>,
  )
  return within(container)
}

// Josue (2 Dec 2026), P13: Portfolio 2's Activity rail gets v4's footer, "1–6 of N" beside numbered pages.
describe("Activity feed pager", () => {
  it("keeps the current Portfolio's feed as it was: ten rows, then Show more, no pager", () => {
    const view = renderFeed(14)
    expect(view.getByText("Row 9")).toBeInTheDocument()
    expect(view.queryByText("Row 10")).toBeNull()
    expect(view.getByRole("button", { name: "Show more" })).toBeInTheDocument()
    expect(view.queryByTestId("table-pager-range")).toBeNull()
    expect(view.queryByRole("navigation")).toBeNull()
  })

  it("pages the rail six rows at a time with the shown range beside numbered pages", () => {
    const view = renderFeed(14, 6)
    const pager = view.getByRole("navigation", { name: "Activity pages" })
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("1–6 of 14")
    expect(within(pager).getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page")
    expect(within(pager).getByRole("button", { name: "3" })).toBeInTheDocument()
    expect(view.queryByText("Show more")).toBeNull()

    fireEvent.click(within(pager).getByRole("button", { name: "2" }))
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("7–12 of 14")
    // P27: each row is titled by its action and token ("Swap ETH").
    expect(view.getByText(new RegExp(`^${TYPE_LABELS[6]} `))).toBeInTheDocument()
    expect(view.queryByText(new RegExp(`^${TYPE_LABELS[0]} `))).toBeNull()

    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }))
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("13–14 of 14")
  })

  it("shows the range without page buttons when one page holds every row", () => {
    const view = renderFeed(3, 6)
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("1–3 of 3")
    expect(view.queryByRole("button", { name: "Next page" })).toBeNull()
  })
})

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
    expect(supplyRow).toHaveTextContent("Supply USDC")
    expect(supplyRow).toHaveTextContent("$1")
    expect(withdrawRow).toHaveTextContent("Withdraw WBTC")
    expect(pledgeRow).toHaveTextContent("Pledge WETH/USDC")
    fireEvent.click(supplyRow!)
    expect(nav.push).toHaveBeenCalledWith(expect.stringContaining("sim-usdc"))
  })
})

// P31: the feed's large rows, one size up from the account panel's. V27: Portfolio's flat rail draws the compact rows,
// each opening on its action's small round icon.
describe("Activity rail's large rows", () => {
  afterEach(cleanup)

  function firstRow(size: { rowSize?: "large"; pageSize?: number; maxRows?: number; variant?: "tiles" }) {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={rows(2)} {...size} />
      </DisplayPreferencesProvider>,
    )
    const row = within(container).getAllByTestId("activity-rail-row")[0]
    if (!row) throw new Error("no activity row")
    return { row: row.className.split(/\s+/), icon: row.firstElementChild?.className.split(/\s+/) ?? [] }
  }

  it("steps the large rows up one size, keeps the account panel's, and draws Portfolio's flat rail compact", () => {
    const large = firstRow({ pageSize: 6, rowSize: "large" })
    expect(large.row).toEqual(expect.arrayContaining(["grid-cols-[36px_minmax(0,1fr)_auto]", "py-3.5"]))
    expect(large.icon).toContain("size-9")
    cleanup()
    const panel = firstRow({ maxRows: 3 })
    expect(panel.row).toEqual(expect.arrayContaining(["grid-cols-[32px_minmax(0,1fr)_auto]", "py-3"]))
    expect(panel.icon).toContain("size-8")
    const rail = readFileSync(resolve(__dirname, "../activity-rail.tsx"), "utf8")
    expect(rail).not.toContain('rowSize="large"')
    expect(rail).toContain('pageSize={RAIL_PAGE_ROWS} pager="plain"')
  })

  // 21 Dec (Josue): Portfolio's Activity sits in a gray panel, each row a white rounded tile.
  it("draws each row as a rounded tile in Portfolio's panel", () => {
    const tile = firstRow({ pageSize: 6, variant: "tiles" })
    expect(tile.row).toEqual(expect.arrayContaining(["rounded-[10px]", "bg-background", "dark:bg-surface-raised"]))
    const rail = readFileSync(resolve(__dirname, "../activity-rail.tsx"), "utf8")
    expect(rail).toContain('variant="tiles"')
    expect(rail).toContain("className={PANEL_SURFACE_CLASS}")
  })
})
