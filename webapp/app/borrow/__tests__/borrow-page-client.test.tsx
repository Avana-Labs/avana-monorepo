import type { ReactElement } from "react"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { BorrowPageHero } from "@/app/borrow/borrow-page-hero"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { BorrowPageData } from "@/app/lib/data/providers/borrow"

// Hero figures roll their digits (one span per character): match the whole figure.
const figures = (text: string) =>
  screen.queryAllByText((_, el) => Boolean(el?.classList.contains("rolling-number") && el.textContent === text))

// The hero reads display preferences (currency / hide-amounts), so renders need the provider.
function renderWithPrefs(ui: ReactElement) {
  return render(<DisplayPreferencesProvider>{ui}</DisplayPreferencesProvider>)
}

vi.mock("@/app/borrow/borrow-workspace-shell", () => ({
  BorrowWorkspaceShell: () => <div data-testid="borrow-workspace-shell" />,
}))

const basePageData = {
  walletId: "wallet-1",
  borrowSessionSeed: '{"stub":true}',
  poolCatalog: [
    {
      id: "market-1",
      name: "WETH / USDC",
      venue: "Uniswap v3",
      feeTier: "0.30%",
      tvlUsd: 100_000_000,
      availableUsd: 25_000_000,
      change24hPct: 1.1,
      spoke: "uni-v3-bluechip",
      ltv: 78,
      dexes: [{ id: "uniswap", label: "Uniswap" }],
      borrowableTokens: [],
      aprMin: 4.7,
      aprMax: 5.9,
      riskPremiumBps: 70,
      visuals: [
        {
          symbol: "WETH",
          shortLabel: "W",
          bgClass: "bg-indigo-100",
          textClass: "text-indigo-700",
          iconUrl: "/weth.png",
        },
        { symbol: "USDC", shortLabel: "U", bgClass: "bg-sky-100", textClass: "text-sky-700", iconUrl: "/usdc.png" },
      ],
      collateralExampleUsd: 1000,
      trendUp: true,
    },
  ],
  heroMetrics: {
    totalTvlUsd: 327_400_000,
    totalCollateralUsd: 315_700_000,
    availableCreditUsd: 92_700_000,
    outstandingLoansUsd: 159_800_000,
    totalTvlChangePct: 2.03,
  },
  borrowableAssets: [],
  pendingRows: [],
  dexes: [],
  collateralPools: [],
  initialDebts: {},
  borrowSnapshot: {
    totalBorrowedUsd: 0,
    availableCreditUsd: 0,
    totalCollateralUsd: 0,
    liquidationValueUsd: 0,
    healthFactor: null,
  },
} as unknown as BorrowPageData

describe("BorrowPageHero", () => {
  it("renders fetched hero metrics and market rows without recomputing them locally", () => {
    renderWithPrefs(<BorrowPageHero pageData={basePageData} />)

    expect(screen.getByText("Collateral pledged", { selector: "p" })).toBeInTheDocument()
    // Each figure renders twice: the desktop layout and the phone's one row of three.
    expect(figures("$327.40M")).toHaveLength(2)
    // "Total Collateral" ($315.7M) was dropped in the one-stat-per-page hero refactor.
    expect(figures("$92.70M")).toHaveLength(2)
    expect(figures("$159.80M")).toHaveLength(2)
    const phone = screen.getByTestId("borrow-hero-phone-stats")
    expect(phone.className).toContain("grid-cols-3")
    expect(Array.from(phone.children).map((cell) => cell.firstElementChild?.textContent)).toEqual([
      "Pledged",
      "Available",
      "Borrowed",
    ])
    // No network tag and no "pledged through Loop" line: the header's strip names the network.
    expect(screen.queryByText(/pledged through Loop/)).not.toBeInTheDocument()
    // Each Trending pool reads on two lines: the pair, then "<LTV> LTV · <APY> APY" (no "Max", no
    // "Fee"; it is a liquidity pool), the fee APY's full name being the APY's tooltip. Max LTV is 78% / 1.10
    // (70.9%), shown whole and rounded down as every table shows it.
    const pair = screen.getByText("WETH / USDC")
    const secondLine = pair.nextElementSibling as HTMLElement
    expect(Array.from(secondLine.children).map((part) => part.textContent)).toEqual(["70% LTV", "·", "5.30% APY"])
    expect(within(secondLine).getByText("5.30% APY")).toHaveAttribute("title", "Fee APY")
    expect(screen.queryByText(/Fee APY|Max LTV/)).not.toBeInTheDocument()
    // Every card names its venue, a pair listed once too.
    expect(pair.textContent).toBe("WETH / USDC · Uniswap v3")
  })

  it("names the venue of a pair listed at more than one", () => {
    const [pool] = basePageData.poolCatalog
    const pageData = {
      ...basePageData,
      poolCatalog: [
        pool,
        { ...pool, id: "market-2", venue: "Uniswap v2 LPs", spoke: "uni-v2", ltv: 65, tvlUsd: 50_000_000 },
      ],
    } as unknown as BorrowPageData
    renderWithPrefs(<BorrowPageHero pageData={pageData} />)
    // The card shows one of the two; its venue says which.
    expect(screen.getAllByText("· Uniswap v3").length).toBeGreaterThan(0)
  })

  it("formats billion-scale hero metrics with compact suffix", () => {
    const pageData = {
      ...basePageData,
      heroMetrics: {
        totalTvlUsd: 6_885_000_000,
        totalCollateralUsd: 315_700_000,
        availableCreditUsd: 92_700_000,
        outstandingLoansUsd: 159_800_000,
        totalTvlChangePct: 2.03,
      },
    } as unknown as BorrowPageData

    renderWithPrefs(<BorrowPageHero pageData={pageData} />)

    expect(figures("$6.89B")).toHaveLength(2)
  })
})
