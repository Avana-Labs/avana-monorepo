import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AvanaIdentityContext, BorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { AllocationBreakdownCard, allocationPairSymbols, foldAllocationRows } from "../AllocationBreakdownCard"
import { pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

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
  allocation: [pool("weth-usdc", "WETH / USDC", "0.05%", 62.5, 80), pool("wbtc-usdc", "WBTC / USDC", "0.30%", 37.5, 75)],
} as unknown as AssetDetail

/** The connected wallet holds $2,500 of the WETH / USDC pool's LP and none of the other. */
function renderCard(access: TransactAccess) {
  const borrow = { state: { accounts: { w1: { walletLpBalancesUsd6: { "weth-usdc": 2_500_000_000n } } } } }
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
  it("draws 13px text at auto widths, in one-line rows with no line between them", () => {
    renderCard("ready")
    const table = screen.getByRole("table")
    expect(classesOf(table)).toEqual(expect.arrayContaining(["text-[13px]", "table-auto"]))
    expect(classesOf(table)).not.toContain("table-fixed")
    expect(classesOf(table.parentElement)).toContain("overflow-x-auto")
    expect(classesOf(table.querySelector("tbody")).filter((name) => name.startsWith("divide-"))).toEqual([])
    const [, firstRow] = within(table).getAllByRole("row")
    expect(classesOf(firstRow)).not.toContain("h-[66px]")
    const cells = Array.from(firstRow!.children)
    expect(cells).toHaveLength(6)
    for (const cell of cells) {
      expect(classesOf(cell)).toEqual(expect.arrayContaining(["py-2.5", "align-middle"]))
    }
    // The # on phones and from xl; Collateral Factor and Allocation as 14px figures, right-aligned, from sm.
    expect(classesOf(cells[0])).toContain("sm:max-xl:hidden")
    expect(classesOf(cells[0])).not.toContain("hidden")
    expect(classesOf(within(table).getByRole("columnheader", { name: "#" }))).toContain("sm:max-xl:hidden")
    for (const figure of [cells[3], cells[4]]) {
      expect(classesOf(figure)).toEqual(expect.arrayContaining(["text-[14px]", "tabular-nums", "text-right", "max-sm:hidden"]))
    }
    expect(cells[3]!.textContent).toBe("80%")
    expect(cells[4]!.textContent).toBe("62.50%")
    // C49: a phone shows #, the pair and one figure its header's menu picks, Allocation first.
    expect(classesOf(cells[2])).toEqual(expect.arrayContaining(["sm:hidden", "text-right"]))
    expect(cells[2]!.textContent).toBe("62.50%")
    pickFromMenu(table.querySelector("[data-testid=phone-figure-menu]")!, "Collateral Factor")
    expect(within(table).getAllByRole("row")[1]!.children[2]!.textContent).toBe("80%")
  })

  it("draws the pair on one line: two overlapping 20px icons, the pool's name (a link), its venue and fee tier muted", () => {
    renderCard("guest")
    const name = screen.getByText("WETH / USDC")
    expect(name.tagName).toBe("A")
    expect(classesOf(name)).toEqual(expect.arrayContaining(["text-[14px]", "whitespace-nowrap"]))
    const line = name.parentElement!
    expect(classesOf(line)).toEqual(expect.arrayContaining(["flex", "items-center"]))
    const [icons, , caption] = Array.from(line.children)
    const [first, second] = Array.from(icons!.children)
    expect(classesOf(first)).toContain("size-5")
    expect(classesOf(second)).toEqual(expect.arrayContaining(["size-5", "-ml-1.5"]))
    expect(caption!.textContent).toBe("Uniswap v3 · 0.05%")
    expect(classesOf(caption)).toEqual(expect.arrayContaining(["text-[13px]", "whitespace-nowrap", "text-muted-foreground"]))
  })

  it("shows the wallet's LP in USD as the figure, a muted dash where it holds none, and opens a pool from its row", () => {
    renderCard("ready")
    const table = screen.getByRole("table")
    expect(within(table).getByRole("columnheader", { name: "Wallet balance" })).toBeInTheDocument()
    const held = within(table).getByText("WETH / USDC").closest("tr")!
    expect(classesOf(within(held).getByText("$2,500.00"))).toContain("text-foreground")
    const none = within(table).getByText("WBTC / USDC").closest("tr")!
    expect(classesOf(within(none).getByText("—"))).toContain("text-muted-foreground")
    fireEvent.click(held.children[2]!)
    expect(navigation.push).toHaveBeenCalledWith("/borrow/collateral/weth-usdc")
  })
})

// Josue (22 Dec 2026): the Sepolia GHO page listed 42 rows, "USDC / GHO" six times with no fee tier, and raw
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
