import type { ReactNode } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AvanaIdentityContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { BorrowableAssetRef } from "@/app/lib/borrow-detail/cross-market"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { AssetsYouCanBorrowSection } from "../CrossMarketReferenceSections"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/borrow/markets/pool",
  useSearchParams: () => new URLSearchParams(),
}))

afterEach(cleanup)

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

// D7: Assets You Can Borrow shows the connected wallet's balance of each asset, at the shared table size.
describe("a detail table's Wallet balance column", () => {
  it("shows the amount over its USD value, and a dash for an asset the wallet holds none of", () => {
    renderSection("ready", { "chain-1-core-usdc": 1250 })
    const table = screen.getByRole("table")
    expect(within(table).getByRole("columnheader", { name: "Wallet balance" })).toBeInTheDocument()
    const usdcRow = within(table).getByText("USD Coin").closest("tr")!
    expect(within(usdcRow).getByText("1,250 USDC")).toBeInTheDocument()
    expect(within(usdcRow).getByText("$1,250.00").className).toContain("text-muted-foreground")
    const ghoRow = within(table).getAllByText("GHO")[0]!.closest("tr")!
    expect(within(ghoRow).getByText("—")).toBeInTheDocument()
  })

  it("hides the column when no wallet is connected", () => {
    renderSection("guest", {})
    expect(screen.queryByRole("columnheader", { name: "Wallet balance" })).not.toBeInTheDocument()
  })

  it("draws the asset at the shared size, its name whole and the row 66px tall", () => {
    renderSection("ready", {})
    const name = screen.getByText("USD Coin")
    expect(name.closest("span[class*='whitespace-nowrap']")).not.toBeNull()
    expect(name.closest("tr")!.className).toContain("h-[66px]")
  })
})
