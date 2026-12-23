import type { ReactNode } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AvanaIdentityContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { BorrowableAssetRef } from "@/app/lib/borrow-detail/cross-market"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { AssetsYouCanBorrowSection } from "../CrossMarketReferenceSections"
import { WalletBalanceCell } from "../detail-wallet-balances"

const navigation = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, prefetch: vi.fn() }),
  usePathname: () => "/borrow/collateral/pool",
  useSearchParams: () => new URLSearchParams(),
}))

afterEach(() => {
  cleanup()
  navigation.push.mockClear()
})

const classesOf = (element: Element | null | undefined) => element?.getAttribute("class")?.split(" ") ?? []

const usdc: BorrowableAssetRef = {
  id: "usdc",
  name: "USD Coin",
  symbol: "USDC",
  visual: { symbol: "USDC", shortLabel: "USDC", bgClass: "", textClass: "", iconUrl: "/asset-icons/usdc.png" },
  apy: 4.2,
  href: "/borrow/assets/usdc",
}
const gho: BorrowableAssetRef = { ...usdc, id: "gho", name: "GHO", symbol: "GHO", href: "/borrow/assets/gho" }

function renderSection(access: TransactAccess, balances: Record<string, number>) {
  const lend = {
    state: {
      markets: { "chain-1-core-usdc": { marketId: "chain-1-core-usdc", asset: { symbol: "USDC" } } },
      walletBalances: { w1: balances },
    },
  }
  const wrap = (node: ReactNode) => (
    <TransactAccessContext.Provider value={access}>
      <AvanaIdentityContext.Provider value={{ walletId: "w1", walletAddress: "0x1" }}>
        <LendSessionContext.Provider value={lend as never}>
          <TokenPricesContext.Provider value={{ usdc: 1 }}>{node}</TokenPricesContext.Provider>
        </LendSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </TransactAccessContext.Provider>
  )
  return render(wrap(<AssetsYouCanBorrowSection collateralLabel="WETH / USDC" assets={[usdc, gho]} />))
}

// D7: Assets You Can Borrow shows the connected wallet's balance of each asset, in the Activity History's look.
describe("a detail table's Wallet balance column", () => {
  it("shows the amount, then its USD value muted, on one line, and a zero amount for an asset the wallet holds none of", () => {
    renderSection("ready", { "chain-1-core-usdc": 1250 })
    const table = screen.getByRole("table")
    expect(within(table).getByRole("columnheader", { name: "Wallet balance" })).toBeInTheDocument()
    const usdcRow = within(table).getByText("USD Coin").closest("tr")!
    const amount = within(usdcRow).getByText("1,250.00 USDC")
    const usd = within(usdcRow).getByText("$1,250.00")
    // One right-aligned line: the amount, then its value beside it.
    expect(usd.parentElement).toBe(amount.parentElement)
    expect(classesOf(amount.parentElement)).toEqual(expect.arrayContaining(["flex", "items-center", "justify-end"]))
    expect(classesOf(amount)).toEqual(
      expect.arrayContaining(["text-[14px]", "tabular-nums", "whitespace-nowrap", "text-foreground"]),
    )
    expect(classesOf(usd)).toEqual(expect.arrayContaining(["text-[14px]", "whitespace-nowrap", "text-muted-foreground"]))
    const ghoRow = within(table).getAllByText("GHO")[0]!.closest("tr")!
    expect(within(ghoRow).getByText("0.00 GHO")).toBeInTheDocument()
    expect(classesOf(within(ghoRow).getByText("$0.00"))).toContain("text-muted-foreground")
    expect(within(ghoRow).queryByText("—")).not.toBeInTheDocument()
  })

  it("hides the column when no wallet is connected", () => {
    renderSection("guest", {})
    expect(screen.queryByRole("columnheader", { name: "Wallet balance" })).not.toBeInTheDocument()
  })

  it("shows an LP's balance, read in USD only, as the figure, and a muted dash when there is none", () => {
    render(<WalletBalanceCell usd={2500} />)
    const value = screen.getByText("$2,500.00")
    expect(classesOf(value)).toEqual(expect.arrayContaining(["text-[14px]", "tabular-nums", "text-foreground"]))
    expect(classesOf(value)).not.toContain("text-muted-foreground")
    cleanup()
    render(<WalletBalanceCell usd={0} />)
    expect(classesOf(screen.getByText("—"))).toContain("text-muted-foreground")
  })
})

// The product owner found the detail tables too big beside the Activity History (15px text, 66px rows, 32px icons,
// two-line cells): Assets You Can Borrow draws in its look (lib/ui/detail-table.ts).
describe("Assets You Can Borrow in the Activity History's look", () => {
  it("draws 13px text at auto widths, in one-line rows with no line between them", () => {
    renderSection("ready", {})
    const table = screen.getByRole("table")
    // Auto widths, so a name is never cut (a narrow screen scrolls the table instead).
    expect(classesOf(table)).toEqual(expect.arrayContaining(["text-[13px]", "table-auto"]))
    expect(classesOf(table)).not.toContain("table-fixed")
    expect(classesOf(table.parentElement)).toContain("overflow-x-auto")
    expect(classesOf(table.querySelector("tbody")).filter((name) => name.startsWith("divide-"))).toEqual([])
    const [, firstRow] = within(table).getAllByRole("row")
    expect(classesOf(firstRow)).not.toContain("h-[66px]")
    expect(classesOf(firstRow)).toEqual(expect.arrayContaining(["group", "cursor-pointer"]))
    const cells = Array.from(firstRow!.children)
    for (const cell of cells) {
      expect(classesOf(cell)).toEqual(expect.arrayContaining(["py-2.5", "align-middle"]))
    }
    // The # at the table's 13px, on phones and from xl (it is hidden beside the sidebar from sm to xl).
    expect(classesOf(cells[0])).toEqual(expect.arrayContaining(["text-[13px]", "sm:max-xl:hidden"]))
    expect(classesOf(cells[0])).not.toContain("text-[15px]")
    expect(classesOf(cells[0])).not.toContain("hidden")
    expect(classesOf(within(table).getByRole("columnheader", { name: "#" }))).toContain("sm:max-xl:hidden")
    // C49: a phone's one figure (APY first), right-aligned; from sm APY's own column, a 14px figure.
    expect(classesOf(cells[2])).toEqual(expect.arrayContaining(["sm:hidden", "text-right"]))
    expect(cells[2]!.textContent).toBe(cells[3]!.textContent)
    expect(classesOf(cells[3])).toEqual(
      expect.arrayContaining(["text-[14px]", "tabular-nums", "text-right", "max-sm:hidden"]),
    )
  })

  it("draws the asset on one line: its 20px icon, its name (a link) and its ticker muted", () => {
    renderSection("guest", {})
    const name = screen.getByText("USD Coin")
    expect(name.tagName).toBe("A")
    expect(name.getAttribute("href")).toBe("/borrow/assets/usdc")
    expect(classesOf(name)).toEqual(expect.arrayContaining(["text-[14px]", "whitespace-nowrap", "text-foreground"]))
    const line = name.parentElement!
    expect(classesOf(line)).toEqual(expect.arrayContaining(["flex", "items-center"]))
    const [icon, , caption] = Array.from(line.children)
    expect(classesOf(icon)).toContain("size-5")
    expect(classesOf(icon)).not.toContain("size-8")
    expect(caption!.textContent).toBe("USDC")
    expect(classesOf(caption)).toEqual(expect.arrayContaining(["text-[13px]", "whitespace-nowrap", "text-muted-foreground"]))
  })

  it("opens the asset when its row is clicked", () => {
    renderSection("guest", {})
    fireEvent.click(screen.getByText("USD Coin").closest("tr")!.children[2]!)
    expect(navigation.push).toHaveBeenCalledWith("/borrow/assets/usdc")
  })
})
