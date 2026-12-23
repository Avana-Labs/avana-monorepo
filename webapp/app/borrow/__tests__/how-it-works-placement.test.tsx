import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { BorrowPageData } from "@/app/lib/data/providers/borrow"
import type { LoopFeaturedMarket } from "@/app/lib/loop-system/types"
import { EMPTY_MARKET_FILTERS } from "@/app/lib/markets/filters"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/borrow",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/borrow/borrow-workspace-shell", () => ({ BorrowWorkspaceShell: () => null }))

import { BorrowPageHero } from "@/app/borrow/borrow-page-hero"
import { TabsBar } from "@/app/borrow/components/tabs-bar"
import { ExploreLoopsMarketsTable } from "@/app/loop/components/explore-loops-markets-table"
import { LoopFeatured } from "@/app/loop/components/loop-featured"

afterEach(cleanup)

const HOW = { name: /How it works/ }

/** The button comes before the search box in the document: just left of it in the row. */
function expectBefore(first: Element, second: Element) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
}

const borrowPage = {
  poolCatalog: [],
  heroMetrics: {
    totalTvlUsd: 1,
    totalCollateralUsd: 1,
    availableCreditUsd: 1,
    outstandingLoansUsd: 1,
    totalTvlChangePct: 0,
  },
  borrowableAssets: [],
} as unknown as BorrowPageData

const featured: LoopFeaturedMarket = {
  marketId: "a",
  href: "/loop/markets/a",
  category: "stable",
  pairLabel: "USDC / USDT",
  token0Symbol: "USDC",
  token1Symbol: "USDT",
  debtSymbol: "GHO",
  netApyPct: 12,
  series: { values: [10, 11, 12], timestamps: [1, 2, 3], seeded: false },
}

// C27: on /borrow and /loop, "How it works" sits in the filter row just before the search, as on /lend.
describe("How it works on Borrow and Loop", () => {
  it("Borrow: in the filter row before the search, and gone from the Trending header and the hero", () => {
    render(
      <DisplayPreferencesProvider>
        <BorrowPageHero pageData={borrowPage} />
      </DisplayPreferencesProvider>,
    )
    expect(screen.queryByRole("button", HOW)).toBeNull()
    // The carousel keeps its arrows.
    expect(screen.getByRole("button", { name: "Next explore" })).toBeInTheDocument()
    cleanup()

    render(
      <TabsBar
        items={[]}
        marketOptions={[]}
        filters={EMPTY_MARKET_FILTERS}
        onFiltersChange={() => undefined}
        assetOptions={[]}
        search=""
        onSearchChange={() => undefined}
      />,
    )
    const row = screen.getByTestId("market-filters")
    expectBefore(within(row).getByRole("button", HOW), within(row).getByRole("textbox", { name: "Search markets" }))
  })

  it("Loop: in the table's filter row before the search, and gone from the Featured header", () => {
    render(<LoopFeatured markets={[featured]} />)
    expect(screen.queryByRole("button", HOW)).toBeNull()
    expect(screen.getByRole("button", { name: "Next featured" })).toBeInTheDocument()
    cleanup()

    // The same filter row as Borrow's (MarketFiltersBar): How it works just before the search.
    render(<ExploreLoopsMarketsTable rows={[]} pageSize={12} />)
    const row = screen.getByTestId("market-filters")
    expectBefore(within(row).getByRole("button", HOW), within(row).getByRole("textbox", { name: "Search markets" }))
  })
})
