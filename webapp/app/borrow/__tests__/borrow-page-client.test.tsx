import type { ReactElement } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { stubWindowWidth, unstubWindow } from "@/app/lib/ui/__tests__/window-width-test-utils"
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

    expect(screen.getByText("Collaterals Pledged", { selector: "p" })).toBeInTheDocument()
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
    // Each Trending pool reads on two lines (C9): the pair, then "<LTV> LTV · <APY> APY" (no "Max", no
    // "Fee"; it is a liquidity pool), the fee APY's full name being the APY's tooltip.
    const pair = screen.getByText("WETH / USDC")
    const secondLine = pair.nextElementSibling as HTMLElement
    expect(Array.from(secondLine.children).map((part) => part.textContent)).toEqual(["78% LTV", "·", "5.30% APY"])
    expect(within(secondLine).getByText("5.30% APY")).toHaveAttribute("title", "Fee APY")
    expect(screen.queryByText(/Fee APY|Max LTV/)).not.toBeInTheDocument()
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

describe("BorrowPageHero in a window of known width", () => {
  afterEach(() => {
    cleanup()
    unstubWindow()
  })
  // Ten pools: five Trending cards of two.
  const pools = Array.from({ length: 10 }, (_, index) => ({
    ...basePageData.poolCatalog[0]!,
    id: `market-${index}`,
    name: `TK${index} / USDC`,
    tvlUsd: 100_000_000 - index,
  }))
  const pageData = { ...basePageData, poolCatalog: pools } as unknown as BorrowPageData
  const cards = (host: Element) => host.querySelectorAll("[data-carousel-card]").length

  it("draws the wide figures alone from 768, and the Trending cards that fit its row", () => {
    cleanup()
    stubWindowWidth(1440)
    const wide = renderWithPrefs(<BorrowPageHero pageData={pageData} />)
    expect(figures("$327.40M")).toHaveLength(1)
    expect(screen.queryByTestId("borrow-hero-phone-stats")).not.toBeInTheDocument()
    expect(cards(wide.container)).toBe(3)
    expect(screen.queryByRole("button", { name: "Next explore" })).not.toBeInTheDocument()
    cleanup()
    stubWindowWidth(768)
    expect(cards(renderWithPrefs(<BorrowPageHero pageData={pageData} />).container)).toBe(2)
  })

  it("draws the phone's row of figures alone on a phone, and every Trending card on its rail", () => {
    cleanup()
    stubWindowWidth(375)
    const { container } = renderWithPrefs(<BorrowPageHero pageData={pageData} />)
    expect(figures("$327.40M")).toHaveLength(1)
    expect(within(screen.getByTestId("borrow-hero-phone-stats")).getByText("Pledged")).toBeInTheDocument()
    expect(cards(container)).toBe(5)
    expect(screen.getByRole("button", { name: "Next explore" })).toBeInTheDocument()
  })

  it("draws every layout while the window's width is not known, as the server does", () => {
    cleanup()
    const { container } = renderWithPrefs(<BorrowPageHero pageData={pageData} />)
    expect(figures("$327.40M")).toHaveLength(2)
    expect(cards(container)).toBe(5)
  })
})
