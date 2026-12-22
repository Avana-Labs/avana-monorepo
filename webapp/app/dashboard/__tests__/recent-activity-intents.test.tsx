import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"
import type { WalletIntent } from "@/app/lib/activity/intent-rows"
import { rememberIntentToken, resetIntentTokenHintsForTests } from "@/app/lib/activity/intent-token-hints"
import { rememberReceipt, resetRememberedReceiptsForTests } from "@/app/lib/activity/receipt-snapshots"
import { activityRowMatches } from "@/app/transactions/activity-page-client"

const state = vi.hoisted(() => ({
  intents: undefined as WalletIntent[] | undefined,
  indexed: [] as unknown[],
  sandbox: false,
  loading: false,
  queryArgs: [] as unknown[],
}))

const push = vi.hoisted(() => vi.fn())

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (_ref: unknown, args: unknown) => {
    state.queryArgs.push(args)
    return args === "skip" ? undefined : state.intents
  },
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/activity/use-wallet-activity", () => ({
  useWalletActivity: () => ({
    rows: state.indexed,
    isLoading: state.loading,
    isLoadingMore: false,
    hasMore: false,
    loadMore: vi.fn(),
  }),
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => state.sandbox,
}))
vi.mock("@/app/lib/activity/receipt-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/activity/receipt-links")>()),
  useActiveChainExplorerBase: () => "https://sepolia.etherscan.io",
}))

const WALLET = "0x00000000000000000000000000000000000a11ce"
const H1 = `0x${"1".repeat(64)}`
const H2 = `0x${"2".repeat(64)}`

function intent(txHash: string, kind: string, status: string): WalletIntent {
  return {
    chainId: 11155111,
    txHash,
    kind,
    status,
    submittedAt: Date.now() - 5_000,
    href: `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

function row(overrides: Partial<PortfolioActivityRow> & { id: string; txHash: string }): PortfolioActivityRow {
  return {
    at: new Date(Date.now() - 4_000).toISOString(),
    product: "lend",
    kind: "supply",
    status: "confirmed",
    amountUsd: 1000,
    primaryLabel: "USDC",
    secondaryLabel: "1,000 USDC",
    ...overrides,
  }
}

function renderActivity(seedRows: PortfolioActivityRow[] = []) {
  return render(
    <DisplayPreferencesProvider>
      <RecentActivity rows={seedRows} walletId={WALLET} />
    </DisplayPreferencesProvider>,
  )
}

const activityRegion = () => within(screen.getByRole("region", { name: "Activity" }))
const rowsWithHash = (hash: string) =>
  screen.queryAllByText(`${hash.slice(0, 6)}...${hash.slice(-4)}`).length +
  screen.queryAllByRole("link", { name: /View transaction/ }).filter((link) => link.textContent?.includes("USDC"))
    .length

beforeEach(() => {
  state.intents = undefined
  state.indexed = []
  state.sandbox = false
  state.loading = false
  state.queryArgs = []
  push.mockClear()
  resetIntentTokenHintsForTests()
  resetRememberedReceiptsForTests()
})
afterEach(() => cleanup())

describe("Activity: loading", () => {
  // Portfolio's rail loads as one piece with Hot markets above it: skeleton rows, never a "Loading…" box.
  it("draws skeleton rows the size of real rows while the feed loads", () => {
    state.loading = true
    render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[]} walletId={WALLET} pageSize={6} rowSize="large" />
      </DisplayPreferencesProvider>,
    )
    const rows = screen.getAllByTestId("activity-rail-row-loading")
    expect(rows).toHaveLength(6)
    expect(screen.getByTestId("activity-rail-loading")).toHaveAttribute("aria-hidden", "true")
    expect(screen.queryByText(/Loading/)).toBeNull()
    for (const loadingRow of rows) expect(loadingRow.children).toHaveLength(3)
  })

  // Sandbox: the engine's rows arrive after the indexed feed settles; until then the rail never reads "No recent activity".
  it("keeps the skeleton rows while the seed rows load", () => {
    render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[]} loading walletId={WALLET} pageSize={6} />
      </DisplayPreferencesProvider>,
    )
    expect(screen.getAllByTestId("activity-rail-row-loading")).toHaveLength(6)
    expect(screen.queryByText("No recent activity.")).toBeNull()
  })
})

describe("Activity: in-flight transactions are rows (QA F-050)", () => {
  it("shows a sent transaction no row shows yet as Pending, opening its in-app receipt, with a live announcement", () => {
    state.intents = [intent(H1, "supply", "pending")]
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    renderActivity()

    const intentRow = screen.getByTestId("activity-intent-row")
    expect(intentRow).toHaveAttribute("data-status", "pending")
    expect(intentRow).toHaveTextContent("Supply")
    expect(intentRow).toHaveTextContent("Pending")
    expect(intentRow).toHaveTextContent(`${H1.slice(0, 6)}...${H1.slice(-4)}`)
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent("Supply: Pending")

    fireEvent.click(intentRow)
    expect(push).toHaveBeenCalledWith(`/transactions/${H1}`)
    expect(openSpy).not.toHaveBeenCalled()
    openSpy.mockRestore()
  })

  it("keeps an intent-only row after a reload once mined, without a Confirmed label, until it is indexed", () => {
    state.intents = [intent(H1, "borrow", "included")]
    const view = renderActivity()
    const intentRow = screen.getByTestId("activity-intent-row")
    expect(intentRow).toHaveAttribute("data-status", "included")
    expect(intentRow).not.toHaveTextContent("Pending")
    expect(activityRegion().queryByText(/Confirmed/)).toBeNull()

    // Indexed: the indexed row replaces it, one row for the transaction.
    state.intents = [intent(H1, "borrow", "indexed")]
    state.indexed = [row({ id: "indexed-1", txHash: H1, product: "borrow", kind: "borrow", primaryLabel: "GHO" })]
    view.rerender(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[]} walletId={WALLET} />
      </DisplayPreferencesProvider>,
    )
    expect(screen.queryByTestId("activity-intent-row")).toBeNull()
    expect(activityRegion().getAllByRole("link")).toHaveLength(1)
  })

  it("dedupes an included intent against the session's row: one row, no Confirmed", () => {
    state.intents = [intent(H1, "supply", "included")]
    renderActivity([row({ id: "session-1", txHash: H1 })])
    expect(screen.queryByTestId("activity-intent-row")).toBeNull()
    expect(activityRegion().getAllByRole("link")).toHaveLength(1)
    expect(activityRegion().queryByText(/Confirmed|Pending/)).toBeNull()
    expect(rowsWithHash(H1)).toBe(1)
  })

  it("dedupes an included intent against an indexed row with the same hash", () => {
    state.intents = [intent(H1, "withdrawCollateral", "included")]
    state.indexed = [
      row({ id: "indexed-1", txHash: H1, product: "borrow", kind: "reduce", primaryLabel: "WETH / USDC" }),
    ]
    renderActivity()
    expect(screen.queryByTestId("activity-intent-row")).toBeNull()
    expect(activityRegion().getAllByRole("link")).toHaveLength(1)
  })

  it("marks the session's row Pending while its transaction is sent and not mined", () => {
    state.intents = [intent(H1, "supply", "pending")]
    renderActivity([row({ id: "session-1", txHash: H1 })])
    expect(screen.queryByTestId("activity-intent-row")).toBeNull()
    const link = activityRegion().getByRole("link")
    expect(link).toHaveTextContent("Pending")
    expect(link.querySelector("[data-pending]")).not.toBeNull()
  })

  it("adds nothing for the final statuses an indexed row already says", () => {
    state.intents = [
      intent(H1, "approve", "confirmed"),
      intent(H2, "borrow", "indexed"),
      intent(`0x${"4".repeat(64)}`, "repay", "dropped"),
    ]
    renderActivity()
    expect(screen.queryByTestId("activity-intent-row")).toBeNull()
    expect(screen.getByText("No recent activity.")).toBeInTheDocument()
  })

  it("shows a reverted transaction as a Failed row with its hash, and a confirmed Swap page swap after a reload", () => {
    state.intents = [intent(H1, "swap", "failed"), intent(H2, "swap", "confirmed")]
    renderActivity()
    const [failed, swapped] = screen.getAllByTestId("activity-intent-row")
    expect(failed).toHaveAttribute("data-status", "failed")
    expect(failed).toHaveTextContent("Swap")
    expect(failed).toHaveTextContent("Failed")
    expect(failed).toHaveTextContent(`${H1.slice(0, 6)}...${H1.slice(-4)}`)
    expect(swapped).toHaveAttribute("data-status", "confirmed")
    expect(swapped).toHaveTextContent("Swap")
    expect(swapped).not.toHaveTextContent("Failed")
  })

  it("reads no intents in Sandbox", () => {
    state.sandbox = true
    state.intents = [intent(H1, "supply", "pending")]
    renderActivity()
    expect(state.queryArgs.every((args) => args === "skip")).toBe(true)
    expect(screen.queryByTestId("activity-intent-row")).toBeNull()
  })

  it("names an in-flight row's token from its receipt, and its approval's, opening the in-app receipt", () => {
    rememberIntentToken(H2, { symbol: "GHO", amountLabel: "100 GHO" })
    state.intents = [
      { ...intent(H1, "approve", "included"), submittedAt: Date.now() - 50_000 },
      { ...intent(H2, "deposit", "included"), submittedAt: Date.now() - 46_000 },
    ]
    render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[]} walletId={WALLET} maxRows={8} variant="panel" />
      </DisplayPreferencesProvider>,
    )
    const rows = screen.getAllByTestId("activity-rail-row")
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent("Supply GHO")
    expect(rows[0]).toHaveTextContent("100 GHO")
    expect(rows[0]!.querySelector("img, [data-token-icon], svg")).not.toBeNull()
    expect(rows[1]).toHaveTextContent("Approve GHO")
    fireEvent.click(rows[0]!)
    expect(push).toHaveBeenCalledWith(`/transactions/${H2}`)
  })
})

// S7-76 (21 Dec, Sepolia): the Swap tab was empty beside a swap in All, and the Trade page's Repay and Remove were under
// no tab: rows the indexer has not stored were dropped by every filter.
describe("Activity: in-flight rows under a tab", () => {
  const show = (filter: (row: PortfolioActivityRow) => boolean) =>
    render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[]} walletId={WALLET} pageSize={20} filter={filter} />
      </DisplayPreferencesProvider>,
    )
  const titles = () => screen.queryAllByTestId("activity-row-title").map((node) => node.textContent)

  it("lists a swap, a Trade-page remove and a loop close under their own tabs", () => {
    rememberIntentToken(H2, { symbol: "USDC", pairSymbol: "USDT", amountLabel: "990.21 USDC + 990.9 USDT" })
    const H3 = `0x${"3".repeat(64)}`
    rememberIntentToken(H3, { symbol: "USDC", pairSymbol: "USDe", amountLabel: "USDC / USDe" })
    rememberReceipt(H3, { amountUsd: 1977.48 } as never)
    state.intents = [intent(H1, "swap", "confirmed"), intent(H2, "withdrawCollateral", "pending"), intent(H3, "close", "included")]
    show((row) => activityRowMatches("swap", row))
    expect(titles()).toEqual(["Swap"])
    cleanup()
    show((row) => activityRowMatches("borrow", row))
    expect(titles()).toEqual(["Remove USDC/USDT LP"])
    expect(screen.getByTestId("activity-rail-row").textContent).not.toMatch(/\+/)
    cleanup()
    show((row) => activityRowMatches("loop", row))
    expect(titles()).toEqual(["Close USDC/USDe"])
    // Its amount in dollars, never the pair's name again.
    expect(screen.getByTestId("activity-rail-row").textContent).toMatch(/\$[\d.,]+K?$/)
  })

  it("does not repeat a transaction whose row the filter hides", () => {
    state.intents = [intent(H1, "withdrawCollateral", "included")]
    state.indexed = [row({ id: "loop", txHash: H1, product: "pool", kind: "close", primaryLabel: "USDC / USDe" })]
    show((item) => activityRowMatches("borrow", item))
    expect(titles()).toEqual([])
  })
})
