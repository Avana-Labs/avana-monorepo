import { fireEvent, render, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AMOUNT_SIGN_BY_KIND,
  activityRowTitle,
  activityTitleSymbol,
  inferActivityTokenSymbol,
  inferActivityTokenSymbols,
  RecentActivity,
  formatRowAmount,
  usdFromTokenAmountLabel,
} from "@/app/dashboard/recent-activity"
import { intentLabel } from "@/app/lib/activity/intent-rows"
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
    expect(push).toHaveBeenCalledWith(`/transactions/${realHash}`)
    expect(openSpy).not.toHaveBeenCalled()
    openSpy.mockRestore()
  })

  it("opens a Sandbox row's in-app receipt", () => {
    network.sandbox = true
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[makeRow({ id: "sim-1", txHash: "sim_lend_abc123" })]} />
      </DisplayPreferencesProvider>,
    )
    fireEvent.click(container.querySelector('[role="link"]') as HTMLElement)
    expect(push).toHaveBeenCalledWith("/transactions/sim_lend_abc123")
  })

  it("opens a mined row's receipt on Anvil too, where there is no explorer", () => {
    const realHash = `0x${"c".repeat(64)}`
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[makeRow({ id: "real-2", txHash: realHash })]} />
      </DisplayPreferencesProvider>,
    )
    fireEvent.click(container.querySelector('[role="link"]') as HTMLElement)
    expect(push).toHaveBeenCalledWith(`/transactions/${realHash}`)
  })

  it("keeps a row without a receipt non-clickable (a simulated hash outside Sandbox)", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[makeRow({ id: "sim-2", txHash: "sim-outside" })]} />
      </DisplayPreferencesProvider>,
    )
    expect(container.querySelector('[role="link"]')).toBeNull()
  })

  it("renders a compact feed without Product, Status, or Txn columns", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          rows={[
            makeRow({
              id: "sim-1",
              txHash: "sim-abc",
              kind: "supply",
              product: "lend",
              primaryLabel: "Supplied WETH",
              secondaryLabel: "3.4747 WETH",
              amountUsd: 6700,
            }),
          ]}
        />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(view.getByText("Supplied WETH")).toBeInTheDocument()
    expect(view.getByText(/Supply · 3\.4747 WETH ·/)).toBeInTheDocument()
    // A supply shows an unsigned amount with an out-of-wallet arrow, not a negative figure.
    expect(view.getByText("$6.7K")).toBeInTheDocument()
    expect(view.getByRole("img", { name: "Out of your wallet" })).toHaveAttribute("data-direction", "out")
    expect(view.queryByText("Lend")).not.toBeInTheDocument()
    expect(view.queryByText("Confirmed")).not.toBeInTheDocument()
    expect(view.queryByText(/sim-abc/)).not.toBeInTheDocument()
    expect(view.queryByText("Product")).not.toBeInTheDocument()
    expect(view.queryByText("Status")).not.toBeInTheDocument()
    expect(view.queryByText("Txn")).not.toBeInTheDocument()
  })

  it("contains the feed in a vertically scrollable panel", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          rows={Array.from({ length: 12 }, (_, index) =>
            makeRow({ id: `sim-${index}`, txHash: `sim-${index}`, primaryLabel: `Row ${index}` }),
          )}
        />
      </DisplayPreferencesProvider>,
    )
    const panel = container.querySelector('[role="region"]')
    expect(panel).toBeTruthy()
    expect(panel?.className).toMatch(/max-h-80/)
    expect(panel?.className).toMatch(/lg:max-h-\[560px\]/)
    expect(panel?.className).toMatch(/overflow-y-auto/)
    expect(panel?.className).toMatch(/border/)
  })

  it("pages the feed in v4's compact rows when given a page size (P27)", () => {
    // One kind per row, so each row reads by its type.
    const kinds = ["supply", "withdraw", "borrow", "repay", "stake", "unstake", "swap", "loop", "deleverage", "close", "open", "reduce", "interest", "rebalance"] as const
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          pageSize={6}
          rows={kinds.map((kind, index) =>
            makeRow({
              id: `sim-${index}`,
              txHash: `sim-${index}`,
              kind,
              primaryLabel: `Row ${index}`,
              at: new Date(Date.UTC(2026, 5, 19, 12, 0, 59 - index)).toISOString(),
            }),
          )}
        />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(container.querySelector(".max-h-80")).toBeNull()
    expect(view.queryByText("Show more")).toBeNull()
    // P27: Portfolio's rail draws v4's compact rows, titled by their action and token.
    expect(view.queryAllByRole("columnheader")).toHaveLength(0)
    expect(view.getAllByTestId("activity-rail-row")).toHaveLength(6)
    expect(view.getByText(/^Supply /)).toBeInTheDocument()
    expect(view.getByText(/^Unstake /)).toBeInTheDocument()
    expect(view.queryByText(/^Swap /)).toBeNull()
    fireEvent.click(view.getByRole("button", { name: "Next page" }))
    expect(view.getByText(/^Swap /)).toBeInTheDocument()
    expect(view.queryByText(/^Supply /)).toBeNull()
  })

  it("shows only the newest rows, in the same compact rows and without a pager, when capped (H15)", () => {
    const kinds = ["supply", "withdraw", "borrow", "repay", "stake"] as const
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          maxRows={3}
          rows={kinds.map((kind, index) =>
            makeRow({
              id: `cap-${index}`,
              txHash: `cap-${index}`,
              kind,
              at: new Date(Date.UTC(2026, 5, 19, 12, 0, 59 - index)).toISOString(),
            }),
          )}
        />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    const rows = view.getAllByTestId("activity-rail-row")
    expect(rows.map((row) => row.textContent?.split(" ")[0])).toEqual(["Supply", "Withdraw", "Borrow"])
    expect(view.queryByRole("navigation")).toBeNull()
    expect(view.queryByRole("button", { name: "Next page" })).toBeNull()
    expect(view.queryByText("Show more")).toBeNull()
    expect(container.querySelector(".max-h-80")).toBeNull()
  })

  // H18: the account panel's rows: no rule between them, the amount as the muted caption, the age on the right.
  it("draws the account panel's rows with no rules, the amount under the title and the age on the right", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          maxRows={8}
          variant="panel"
          rows={[makeRow({ id: "panel-0", txHash: "panel-0", kind: "supply", at: new Date().toISOString() })]}
        />
      </DisplayPreferencesProvider>,
    )
    const list = within(container).getByRole("list", { name: "Activity" })
    expect(list.className).not.toMatch(/divide-y/)
    const row = within(container).getByTestId("activity-rail-row")
    const [, text, age] = [...row.children]
    expect(text?.children[1]?.textContent).toMatch(/\d/)
    expect(age?.className).toContain("text-muted-foreground")
    expect(age?.className).not.toMatch(/tabular|font-data/)
  })

  // AN-11: the panel names an action as Portfolio's rail does: its verb, then the pool's pair or the asset.
  it("names a pool pledge by its pair and a supply by its asset in the panel's rows", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          maxRows={8}
          variant="panel"
          rows={[
            makeRow({
              id: "panel-pledge",
              txHash: "panel-pledge",
              product: "pool",
              kind: "pledge",
              marketId: "BAL-WEIGHTED-80-20-AURA-WETH",
              primaryLabel: "AURA / WETH",
              secondaryLabel: "Pledge",
              at: new Date(Date.now() - 60_000).toISOString(),
            }),
            makeRow({ id: "panel-supply", txHash: "panel-supply", kind: "supply", marketId: "usdc", primaryLabel: "USDC" }),
          ]}
        />
      </DisplayPreferencesProvider>,
    )
    const titles = within(container)
      .getAllByTestId("activity-rail-row")
      .map((row) => within(row).getByTestId("activity-row-title").textContent)
    expect(titles).toEqual(["Pledge AURA/WETH LP", "Supply USDC"])
  })

  it("infers both constituent icons for pool collateral activity", () => {
    expect(
      inferActivityTokenSymbols(
        makeRow({
          id: "pool-withdraw",
          txHash: "sim-pool-withdraw",
          product: "pool",
          kind: "withdraw",
          marketId: "BAL-WEIGHTED-80-20-AURA-WETH",
          primaryLabel: "AURA / WETH",
          secondaryLabel: "Withdraw",
        }),
      ),
    ).toEqual(["AURA", "WETH"])
  })

  // SW (5 Dec): a points redemption read "Redeem AVA" beside "1,000 PTS"; it names its points, under the AVA logo.
  it("titles a points redemption with PTS and keeps the AVA logo", () => {
    const redeem = makeRow({ id: "redeem", txHash: "", product: "rewards", kind: "redeem", primaryLabel: "PTS" })
    expect(activityTitleSymbol(redeem)).toBe("PTS")
    expect(inferActivityTokenSymbol(redeem)).toBe("AVA")
    const claim = makeRow({ id: "claim", txHash: "sim-claim", product: "rewards", kind: "claim", primaryLabel: "AVA" })
    expect(activityTitleSymbol(claim)).toBe("AVA")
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
    expect(view.getByText("$1.0K")).toBeInTheDocument()
    expect(view.getByText(/· 2d$/)).toBeInTheDocument()
    expect(view.getByText("1,500 USDC")).toBeInTheDocument()
    expect(view.getByText("Supply · Oct 3")).toBeInTheDocument()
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

  it("renders the direction from the kind as an arrow, never as a sign on the amount", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity
          rows={[
            makeRow({ id: "borrow", txHash: "sim-borrow", product: "borrow", kind: "borrow", amountUsd: 5 }),
            makeRow({ id: "repay", txHash: "sim-repay", product: "borrow", kind: "repay", amountUsd: 40 }),
            makeRow({ id: "swap", txHash: "sim-swap", product: "swap", kind: "swap", amountUsd: 12 }),
          ]}
        />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(view.getByText("$5.00")).toBeInTheDocument()
    expect(view.getByText("$40.00")).toBeInTheDocument()
    expect(view.getByText("$12.00")).toBeInTheDocument()
    expect(view.queryByText(/^[+-]\$/)).not.toBeInTheDocument()
    // Borrow comes into the wallet, repay goes out of it, and a swap has no arrow.
    expect(view.getAllByRole("img", { name: "Into your wallet" })).toHaveLength(1)
    expect(view.getAllByRole("img", { name: "Out of your wallet" })).toHaveLength(1)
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
    expect(view.getByText("$1.0M")).toBeInTheDocument()
    expect(view.getByRole("img", { name: "Into your wallet" })).toBeInTheDocument()
    expect(view.queryByText(/AVA/)).not.toBeInTheDocument()
  })
})

// A6 (3 Dec 2026): every fee claim reads "Collect fees". The feed records Borrow's fee claim, the reward claims and the
// onboarding grant all as "claim", and only the fee claim is renamed (decision 10 keeps Umbrella's "Claim").
describe("Activity labels of a claim", () => {
  /** The rail rows' titles ("Collect fees ETH"), read from each row's accessible name. */
  const railTitles = (rows: PortfolioActivityRow[]) => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity pageSize={6} rows={rows} />
      </DisplayPreferencesProvider>,
    )
    return within(container)
      .getAllByTestId("activity-rail-row")
      .map((row) => row.getAttribute("aria-label")?.replace(/^View transaction: /, "") ?? "")
  }

  it("names a Borrow or pool fee claim, and an in-flight one, Collect fees", () => {
    const titles = railTitles(
      (["borrow", "pool"] as const).map((product, index) =>
        makeRow({ id: `fees-${product}`, txHash: `0x0${index + 1}`, product, kind: "claim" }),
      ),
    )
    expect(titles).toHaveLength(2)
    for (const title of titles) expect(title).toMatch(/^Collect fees /)
    // An in-flight fee claim (`claimFees`) is titled by its intent's label.
    expect(intentLabel("claimFees")).toBe("Collect fees")
  })

  it("keeps Claim for a rewards claim and the onboarding grant", () => {
    const titles = railTitles(
      (["rewards", "onboarding"] as const).map((product, index) =>
        makeRow({ id: `claim-${product}`, txHash: `0x0${index + 3}`, product: product as never, kind: "claim" }),
      ),
    )
    expect(titles).toHaveLength(2)
    for (const title of titles) expect(title).toMatch(/^Claim /)
  })
})

// Check 104 (Sepolia, 17 Dec): new rows read "10 USDC" beside older rows in $. Every row reads USD.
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

  it("adds up a removed LP's two tokens, and never values a pair's name (S7-36, S7-41)", () => {
    expect(usdFromTokenAmountLabel("990.21 USDC + 990.9 GHO", priceFor)).toBe(formatRowAmount(row({ amountUsd: 990.21 + 990.9 * 0.9997 })))
    expect(usdFromTokenAmountLabel("5 USDC + 5 XYZ", priceFor)).toBeNull()
    expect(usdFromTokenAmountLabel("USDC / USDe", priceFor)).toBeNull()
  })

  it("titles a row in full: the action, the pair and LP, or what a grant sent", () => {
    const title = (over: Record<string, unknown>) => activityRowTitle(row(over), (key) => key)
    expect(title({ product: "borrow", kind: "withdraw", primaryLabel: "USDC / USDT" })).toBe("Remove USDC/USDT LP")
    expect(title({ product: "pool", kind: "withdraw", primaryLabel: "USDC / USDT" })).toBe("Remove USDC/USDT LP")
    expect(title({ product: "pool", kind: "close", primaryLabel: "USDC / USDe" })).toBe("Close USDC/USDe")
    expect(title({ product: "wallet", kind: "grant", primaryLabel: "USDC / DAI LP" })).toBe("Grant USDC/DAI LP")
    expect(title({ product: "wallet", kind: "grant", primaryLabel: "Uniswap v4 LP" })).toBe("Grant Uniswap v4 LP")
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
