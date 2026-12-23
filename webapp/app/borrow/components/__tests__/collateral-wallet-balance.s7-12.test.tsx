import type { ReactNode } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AvanaIdentityContext, BorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { BorrowPoolRow, DexGroup } from "@/app/lib/borrow-market-rows"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { CollateralPoolsTable } from "../collateral-pools-table"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/borrow", useSearchParams: () => new URLSearchParams() }))

afterEach(() => cleanup())

const visual = (symbol: string) => ({ symbol, shortLabel: symbol, bgClass: "", textClass: "" })
const pool = {
  id: "market-full",
  bandIds: ["market-full", "market-custom", "market-custom-005"],
  name: "USDC / USDT",
  venue: "Uniswap v4",
  feeTier: "0.01% · 0.05%",
  tvlUsd: 0,
  spoke: "0xspoke",
  spokeLabel: "Uniswap v4 Stable LPs",
  dexId: "uniswap",
  dexLabel: "Uniswap",
  ltv: 90,
  dexes: [],
  borrowableTokens: [],
  aprMin: 7.6,
  aprMax: 7.6,
  availableUsd: 0,
  riskPremiumBps: 0,
  capacityFilledPct: 0,
  visuals: [visual("USDC"), visual("USDT")],
  constituents: [],
  collateralExampleUsd: 0,
} as unknown as BorrowPoolRow

function renderTable(balances: Record<string, bigint>, options: { loaded?: boolean; row?: Partial<BorrowPoolRow>; pledged?: string; onPledge?: (pool: BorrowPoolRow) => void } = {}) {
  const groups = [
    { dex: { id: "uniswap", label: "Uniswap" }, spokes: [{ spoke: { id: "0xspoke", label: "Uniswap v4 Stable LPs" }, rows: [{ ...pool, ...options.row }] }] },
  ] as unknown as DexGroup[]
  const account = {
    walletLpBalancesUsd6: balances,
    collateralPositions: options.pledged ? [{ marketId: options.pledged, collateralShares: 1n }] : [],
    debtPositions: [],
  }
  const borrow = { state: { accounts: { w1: account } }, lpBalancesLoaded: options.loaded ?? true }
  const wrap = (node: ReactNode) => (
    <TransactAccessContext.Provider value="ready">
      <AvanaIdentityContext.Provider value={{ walletId: "w1", walletAddress: "0x1" }}>
        <BorrowSessionContext.Provider value={borrow as never}>{node}</BorrowSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </TransactAccessContext.Provider>
  )
  const view = render(
    wrap(<CollateralPoolsTable groups={groups} borrowAssetsBySpoke={{}} onViewMarket={vi.fn()} onUseAsCollateral={options.onPledge ?? vi.fn()} onBorrowAsset={vi.fn()} />),
  )
  return view.container.querySelectorAll("tbody tr:first-child td")
}

// S7-12, S7-42: the faucet's LPs and a removed LP sit in one of the pair's band markets, not always in the row's own.
describe("Borrow's collateral table, wallet balance", () => {
  it("sums the wallet's LPs over every band market the row stands for", () => {
    const cells = renderTable({ "market-custom": 1_900_000_000n, "market-custom-005": 100_000_000n, other: 5_000_000n })
    expect(cells[2]?.textContent).toContain("$2.00K")
  })

  it("shows a dash only when the wallet holds none of them", () => {
    expect(renderTable({ other: 5_000_000n })[2]?.textContent).toBe("—")
  })

  it("does not say it holds none while the wallet's LPs are still loading", () => {
    expect(renderTable({}, { loaded: false })[2]?.textContent).not.toContain("—")
  })

  // S7-13: opening on the row's own band, which holds no LP, made the action page pick the pair's LP of another Spoke.
  it("opens Pledge on the band market with the wallet's largest LP", () => {
    const onPledge = vi.fn()
    renderTable({ "market-custom": 5_000_000n, "market-custom-005": 900_000_000n, other: 9_000_000_000n }, { onPledge })
    fireEvent.click(screen.getAllByRole("button", { name: /Pledge/ }).find((button) => button.closest("tbody"))!)
    expect(onPledge.mock.calls[0]?.[0].id).toBe("market-custom-005")
  })

  it("offers Remove in the band market the LP is pledged in", async () => {
    renderTable({}, { pledged: "market-custom" })
    fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByRole("button", { name: "More actions" }))
    const remove = await screen.findByRole("menuitem", { name: /Remove/ })
    expect(remove.closest("a")?.getAttribute("href") ?? remove.getAttribute("href")).toContain("market=market-custom")
  })
})

// S7-102
describe("Borrow's rows of a pool whose hook sets its fee", () => {
  it("carries no Loop tag and says Dynamic fee where the plain twin shows its fee tier", () => {
    const cells = renderTable({}, { row: { feeTier: "", loopPool: true } })
    expect(cells[1]?.textContent).toContain("Dynamic fee")
    expect(cells[1]?.textContent).not.toContain("Loop")
  })
})
