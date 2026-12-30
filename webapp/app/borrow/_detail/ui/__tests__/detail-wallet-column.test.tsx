import type { ReactNode } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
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

function renderSection(access: TransactAccess, balances: Record<string, number>, assets = [usdc, gho]) {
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
  return render(wrap(<AssetsYouCanBorrowSection collateralLabel="WETH / USDC" assets={assets} />))
}

// Assets You Can Borrow shows the connected wallet's balance of each asset, in the Activity History's look.
describe("a detail table's Wallet balance column", () => {
  it("shows the amount, then its USD value muted, on one line, and a dash for an asset the wallet holds none of", () => {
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
    // None held reads "—", never "0.00 GHO $0.00".
    expect(classesOf(within(ghoRow).getByText("—"))).toContain("text-muted-foreground")
    expect(within(ghoRow).queryByText("0.00 GHO")).not.toBeInTheDocument()
    expect(within(ghoRow).queryByText("$0.00")).not.toBeInTheDocument()
  })

  it("prints a token once: GHO's name is its ticker, a USDC listed by its ticker reads USD Coin", () => {
    renderSection("ready", {})
    const table = screen.getByRole("table")
    const ghoRow = within(table).getAllByText("GHO")[0]!.closest("tr")!
    expect(within(ghoRow).getAllByText("GHO")).toHaveLength(1)
    cleanup()
    renderSection("ready", {}, [{ ...usdc, name: "USDC" }])
    expect(screen.getByText("USD Coin")).toBeInTheDocument()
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
