import { fireEvent, render, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AMOUNT_SIGN_BY_KIND,
  inferActivityTokenSymbol,
  RecentActivity,
  formatRowAmount,
  usdFromTokenAmountLabel,
} from "@/app/dashboard/recent-activity"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"

const push = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
}))

const network = vi.hoisted(() => ({ sandbox: false, explorerBase: null as string | null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => network.sandbox,
}))
vi.mock("@/app/lib/activity/receipt-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/activity/receipt-links")>()),
  useActiveChainExplorerBase: () => network.explorerBase,
}))

function makeRow(overrides: Partial<PortfolioActivityRow> & { id: string; txHash: string }): PortfolioActivityRow {
  return {
    at: "2026-06-19T12:00:00.000Z",
    product: "lend",
    kind: "supply",
    status: "confirmed",
    amountUsd: 1000,
    primaryLabel: "Simulated deposit",
    secondaryLabel: "0.4 ETH",
    ...overrides,
  }
}

describe("RecentActivity whole-row navigation", () => {
  beforeEach(() => {
    push.mockClear()
  })

  afterEach(() => {
    network.sandbox = false
    network.explorerBase = null
  })

  it("opens a mined row's in-app receipt, not the explorer", () => {
    network.explorerBase = "https://sepolia.etherscan.io"
    const realHash = `0x${"b".repeat(64)}`
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[makeRow({ id: "real-1", txHash: realHash })]} />
      </DisplayPreferencesProvider>,
    )
    const row = container.querySelector('[role="link"]') as HTMLElement
    fireEvent.click(row)
    expect(push).toHaveBeenCalledWith(`/activity/${realHash}`)
    expect(openSpy).not.toHaveBeenCalled()
    openSpy.mockRestore()
  })

  // Reward points are AVA, so a redemption, a row saved while they read PTS included, says AVA.
  it("names a redemption and a claim of rewards AVA, amount included", () => {
    const redeem = makeRow({ id: "redeem", txHash: "", product: "rewards", kind: "redeem", primaryLabel: "PTS", amountUsd: 1000 })
    expect(formatRowAmount(redeem)).toBe("1,000 AVA")
    expect(inferActivityTokenSymbol(redeem)).toBe("AVA")
    const claim = makeRow({ id: "claim", txHash: "sim-claim", product: "rewards", kind: "claim", primaryLabel: "AVA" })
    expect(inferActivityTokenSymbol(claim)).toBe("AVA")
  })
})

describe("RecentActivity rows older than the indexed window", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-11-17T12:00:00.000Z"))
  })
  afterEach(() => {
    vi.useRealTimers()
    window.localStorage.clear()
  })

  const olderRows = () => [
    makeRow({ id: "recent", txHash: "sim-recent", at: "2026-11-15T12:00:00.000Z", primaryLabel: "Recent" }),
    makeRow({
      id: "older",
      txHash: "sim-older",
      at: "2026-10-03T12:00:00.000Z",
      amountUsd: undefined,
      tokenAmountLabel: "1,500 USDC",
      primaryLabel: "Older",
      secondaryLabel: "",
    }),
    makeRow({
      id: "last-year",
      txHash: "sim-last-year",
      at: "2025-10-03T12:00:00.000Z",
      product: "borrow",
      kind: "borrow",
      amountUsd: undefined,
      tokenAmountLabel: "250 USDC",
      primaryLabel: "Last year",
      secondaryLabel: "",
    }),
  ]

  it("shows the token amount in place of the USD value, and the date instead of an age", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={olderRows()} />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(view.getByText("$1.00K")).toBeInTheDocument()
    expect(view.getByText(/· 2d$/)).toBeInTheDocument()
    expect(view.getByText("1,500 USDC")).toBeInTheDocument()
    expect(view.getByText("Deposit · Oct 3")).toBeInTheDocument()
    expect(view.getByText("250 USDC")).toBeInTheDocument()
    expect(view.getByText("Borrow · Oct 3, 2025")).toBeInTheDocument()
    expect(view.queryByText("$0")).not.toBeInTheDocument()
  })

  it("hides the token amount like a USD value when amounts are hidden", async () => {
    window.localStorage.setItem("avana-show-dollar-amounts", "false")
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={olderRows()} />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    await waitFor(() => expect(view.getAllByText("••••")).toHaveLength(3))
    expect(view.queryByText(/USDC/)).not.toBeInTheDocument()
    expect(view.queryByRole("img", { name: /your wallet/ })).not.toBeInTheDocument()
  })
})

describe("RecentActivity sub-cent amounts", () => {
  it("shows a non-zero repay worth less than a cent as <$0.01, never -$0", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          rows={[
            makeRow({ id: "dust", txHash: `0x${"d".repeat(64)}`, product: "borrow", kind: "repay", amountUsd: 0.0038, primaryLabel: "WBTC", secondaryLabel: "via WBTC/cbBTC" }),
          ]}
        />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(view.getByText("<$0.01")).toBeInTheDocument()
    expect(view.queryByText("-$0")).not.toBeInTheDocument()
  })
})

describe("RecentActivity amount sign convention (#F2)", () => {
  it("assigns a consistent cash-flow sign to every action kind", () => {
    const cashIn: PortfolioActivityRow["kind"][] = ["borrow", "withdraw", "claim", "unstake", "reduce", "close"]
    const cashOut: PortfolioActivityRow["kind"][] = [
      "supply",
      "repay",
      "pledge",
      "stake",
      "open",
      "addCollateral",
      "liquidation",
    ]
    const neutral: PortfolioActivityRow["kind"][] = ["swap", "startCooldown", "rebalance", "interest"]

    for (const kind of cashIn) expect(AMOUNT_SIGN_BY_KIND[kind]).toBe(1)
    for (const kind of cashOut) expect(AMOUNT_SIGN_BY_KIND[kind]).toBe(-1)
    for (const kind of neutral) expect(AMOUNT_SIGN_BY_KIND[kind]).toBe(0)

    expect(AMOUNT_SIGN_BY_KIND.borrow).toBe(1)
    expect(AMOUNT_SIGN_BY_KIND.withdraw).toBe(1)
    expect(AMOUNT_SIGN_BY_KIND.repay).toBe(-1)
    expect(AMOUNT_SIGN_BY_KIND.pledge).toBe(-1)
  })

  it("renders onboarding grants as received USD instead of spent AVA", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          rows={[
            makeRow({
              id: "onboarding-claim",
              txHash: "sim-onboarding",
              product: "onboarding",
              kind: "claim",
              amountUsd: 1_000_000,
              primaryLabel: "Portfolio funded",
              secondaryLabel: "Onboarding grant",
            }),
          ]}
        />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(view.getByText("$1.00M")).toBeInTheDocument()
    expect(view.getByRole("img", { name: "Into your wallet" })).toBeInTheDocument()
    expect(view.queryByText(/AVA/)).not.toBeInTheDocument()
  })
})

// Check 104: new rows read "10 USDC" beside older rows in $. Every row reads USD.
describe("Activity amounts, one unit", () => {
  const priceFor = (symbol: string) => ({ USDC: 1, GHO: 0.9997, WETH: 3000 })[symbol]
  const row = (over: Record<string, unknown>) =>
    ({ id: "a", at: 1, product: "lend", kind: "supply", status: "confirmed", primaryLabel: "", secondaryLabel: "", txHash: "", ...over }) as never

  it("values a token-only row at today's price", () => {
    expect(usdFromTokenAmountLabel("10 USDC", priceFor)).toBe(formatRowAmount(row({ amountUsd: 10 })))
    expect(formatRowAmount(row({ tokenAmountLabel: "1,000.5 GHO" }), priceFor)).toBe(
      formatRowAmount(row({ amountUsd: 1000.5 * 0.9997 })),
    )
    expect(formatRowAmount(row({ tokenAmountLabel: "0.000001 USDC" }), priceFor)).toMatch(/^</)
  })

  it("adds up a removed LP's two tokens, and never values a pair's name", () => {
    expect(usdFromTokenAmountLabel("990.21 USDC + 990.9 GHO", priceFor)).toBe(formatRowAmount(row({ amountUsd: 990.21 + 990.9 * 0.9997 })))
    expect(usdFromTokenAmountLabel("5 USDC + 5 XYZ", priceFor)).toBeNull()
    expect(usdFromTokenAmountLabel("USDC / USDe", priceFor)).toBeNull()
  })

  it("keeps the token amount for a token with no price, and the row's own USD value when it has one", () => {
    expect(formatRowAmount(row({ tokenAmountLabel: "5 XYZ" }), priceFor)).toBe("5 XYZ")
    expect(formatRowAmount(row({ tokenAmountLabel: "5 USDC" }))).toBe("5 USDC")
    expect(formatRowAmount(row({ amountUsd: 299.95, tokenAmountLabel: "2 WETH" }), priceFor)).toBe(
      formatRowAmount(row({ amountUsd: 299.95 })),
    )
    expect(formatRowAmount(row({}), priceFor)).toBe("—")
  })
})
