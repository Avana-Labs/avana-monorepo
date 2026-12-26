import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AvanaIdentityContext, BorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { AllocationBreakdownCard, allocationPairSymbols, foldAllocationRows } from "../AllocationBreakdownCard"

const navigation = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, prefetch: vi.fn() }),
  usePathname: () => "/borrow/assets/usdc",
  useSearchParams: () => new URLSearchParams(),
}))

afterEach(() => {
  cleanup()
  navigation.push.mockClear()
})

const classesOf = (element: Element | null | undefined) => element?.getAttribute("class")?.split(" ") ?? []

const visual = (symbol: string) => ({ symbol, shortLabel: symbol, bgClass: "", textClass: "", iconUrl: null })
const pool = (id: string, poolName: string, feeTier: string, sharePct: number, collateralFactorPct: number) => ({
  id: `usdc-${id}`,
  poolName,
  venueLabel: "Uniswap v3",
  feeTier,
  visuals: [visual(poolName.split(" / ")[0] ?? ""), visual("USDC")],
  sharePct,
  valueUsd: 0,
  utilizationPct: 0,
  borrowAprPct: 0,
  collateralFactorPct,
})
const detail = {
  row: { id: "usdc", marketIds: [] },
  hero: { symbol: "USDC" },
  allocation: [pool("uni-v2-weth-usdc", "WETH / USDC", "0.05%", 62.5, 80), pool("uni-v2-wbtc-usdc", "WBTC / USDC", "0.30%", 37.5, 75)],
} as unknown as AssetDetail

/** The connected wallet holds $2,500 of the WETH / USDC pool's LP and none of the other. */
function renderCard(access: TransactAccess) {
  const borrow = { state: { accounts: { w1: { walletLpBalancesUsd6: { "uni-v2-weth-usdc": 2_500_000_000n } } } } }
  return render(
    <TransactAccessContext.Provider value={access}>
      <AvanaIdentityContext.Provider value={{ walletId: "w1", walletAddress: "0x1" }}>
        <BorrowSessionContext.Provider value={borrow as never}>
          <AllocationBreakdownCard detail={detail} />
        </BorrowSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </TransactAccessContext.Provider>,
  )
}

// The product owner found the detail tables too big beside the Activity History (15px text, 66px rows, 32px icons,
// two-line cells): Supported Collateral draws in its look (lib/ui/detail-table.ts).
describe("Supported Collateral in the Activity History's look", () => {

  it("shows the wallet's LP in USD as the figure, a muted dash where it holds none, and opens a pool from its row", () => {
    renderCard("ready")
    const table = screen.getByRole("table")
    expect(within(table).getByRole("columnheader", { name: "Wallet balance" })).toBeInTheDocument()
    const held = within(table).getByText("WETH / USDC").closest("tr")!
    expect(classesOf(within(held).getByText("$2,500.00"))).toContain("text-foreground")
    const none = within(table).getByText("WBTC / USDC").closest("tr")!
    expect(classesOf(within(none).getByText("—"))).toContain("text-muted-foreground")
    fireEvent.click(held.children[2]!)
    expect(navigation.push).toHaveBeenCalledWith("/borrow/sandbox/collateral/uniswap-v2/weth-usdc")
  })
})

describe("Supported Collateral's Max LTV", () => {
  it("reads each pool's factor held under its liquidation threshold / 1.10, as the Borrow tables do", () => {
    const own = {
      ...detail,
      allocation: [
        // A 70% LTV under an 85% threshold stops at 70%, never 70 / 1.10 (63%).
        { ...pool("uni-v2-weth-usdc", "WETH / USDC", "0.05%", 62.5, 70), liquidationThresholdPct: 85 },
        // No threshold read: the factor stands for it (80 / 1.10 = 72.7%, shown 72%).
        pool("uni-v2-wbtc-usdc", "WBTC / USDC", "0.30%", 37.5, 80),
      ],
    } as unknown as AssetDetail
    render(
      <TransactAccessContext.Provider value={"ready" as TransactAccess}>
        <AvanaIdentityContext.Provider value={{ walletId: "w1", walletAddress: "0x1" }}>
          <BorrowSessionContext.Provider value={{ state: { accounts: {} } } as never}>
            <AllocationBreakdownCard detail={own} />
          </BorrowSessionContext.Provider>
        </AvanaIdentityContext.Provider>
      </TransactAccessContext.Provider>,
    )
    const table = screen.getByRole("table")
    expect(within(within(table).getByText("WETH / USDC").closest("tr")!).getAllByText("70%").length).toBeGreaterThan(0)
    expect(within(within(table).getByText("WBTC / USDC").closest("tr")!).getAllByText("72%").length).toBeGreaterThan(0)
  })
})

// The Sepolia GHO page listed 42 rows, "USDC / GHO" six times with no fee tier, and raw
// "univ4-USDC-USDe-100" with broken icons. One row per pair, readable, with its fee tiers.
describe("Supported Collateral folds a pair's pools into one readable row", () => {
  const raw = (id: string, poolName: string, sharePct: number, valueUsd: number, venueLabel = "") => ({
    ...pool(id, poolName, "", sharePct, 75),
    feeTier: undefined,
    venueLabel,
    valueUsd,
  })

  it("reads mixed-case symbols out of a manifest id", () => {
    expect(allocationPairSymbols("univ4-USDC-USDe-100")).toEqual(["USDC", "USDe"])
    expect(allocationPairSymbols("uni-loop-cbBTC-WBTC-500")).toEqual(["cbBTC", "WBTC"])
    expect(allocationPairSymbols("GHO / USDC")).toEqual(["GHO", "USDC"])
    expect(allocationPairSymbols("market-7")).toBeNull()
  })

  it("adds up a pair's shares, joins its fee tiers lowest first and opens its largest pool", () => {
    const rows = foldAllocationRows([
      raw("m1", "uni-USDC-GHO-500", 10, 100),
      raw("m2", "uni-USDC-GHO-100", 30, 300, "ethereum"),
      raw("m3", "GHO / USDC", 0, 0),
      raw("m4", "univ4-USDC-USDe-100", 60, 600),
    ] as unknown as AssetDetail["allocation"])
    expect(rows).toHaveLength(2)
    const gho = rows.find((row) => row.rowIds.includes("usdc-m1"))!
    expect(gho.poolName).toBe("GHO / USDC")
    expect(gho.feeTier).toBe("0.01% · 0.05%")
    expect(gho.sharePct).toBe(40)
    expect(gho.valueUsd).toBe(400)
    expect(gho.id).toBe("usdc-m2")
    expect(gho.venueLabel).toBe("Ethereum")
    const usde = rows.find((row) => row.rowIds.includes("usdc-m4"))!
    expect(usde.poolName).toBe("USDC / USDe")
    expect(usde.feeTier).toBe("0.01%")
    expect(usde.visuals.map((visual) => visual.symbol.toUpperCase())).toEqual(["USDC", "USDE"])
  })
})
