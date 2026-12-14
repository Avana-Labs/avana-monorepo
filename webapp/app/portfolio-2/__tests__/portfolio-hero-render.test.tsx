import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import type { ComboSeries } from "../chart/combo-chart-model"
import { PortfolioHero, type PortfolioFigures } from "../portfolio-hero"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useQuery: () => undefined,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: false }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
}))
vi.mock("@/app/lib/transact-access", () => ({ useTransactAccess: () => "ready" }))

const DAY = 86_400_000
const EMPTY: ComboSeries = { netValue: [], supplied: [], borrowed: [], healthFactor: [] }

const figures = (overrides: Partial<PortfolioFigures> = {}): PortfolioFigures => ({
  netValueUsd: 1_100,
  netApyPct: 2.23,
  suppliedUsd: 400,
  suppliedApyPct: 4.96,
  borrowedUsd: 100,
  borrowedCaption: null,
  lowestHealthFactor: null,
  lowestHealthWhere: null,
  availableToBorrowUsd: 300,
  spokeCount: 1,
  ...overrides,
})

function renderHero(history: ComboSeries, overrides: Partial<PortfolioFigures> = {}) {
  return render(
    <DisplayPreferencesProvider>
      <PortfolioHero figures={figures(overrides)} history={history} />
    </DisplayPreferencesProvider>,
  )
}

afterEach(() => {
  cleanup()
})

const shown = () => screen.getByTestId("portfolio2-combo-chart").getAttribute("data-shown")

describe("Portfolio 2 hero", () => {
  it("greets by the time of day", () => {
    renderHero(EMPTY)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Good (morning|afternoon|evening)$/)
    expect(screen.getByRole("heading", { level: 1 }).className).toContain(SECTION_TITLE_CLASS)
  })

  it("draws every line in one chart while nothing is picked", () => {
    const now = Date.now()
    renderHero({ ...EMPTY, netValue: [{ time: now - 2 * DAY, value: 1_000, label: "" }] }, { lowestHealthFactor: 1.8 })
    expect(shown()).toBe("netValue,healthFactor,supplied,borrowed")
    expect(screen.getByText("Tap a figure below to show or hide its line", { selector: "span" })).toBeInTheDocument()
  })

  it("shows only a tile's line when tapped, and all again on a second tap", () => {
    renderHero(EMPTY, { lowestHealthFactor: 1.8 })
    fireEvent.click(screen.getByTestId("portfolio2-tile-supplied"))
    expect(shown()).toBe("supplied")
    fireEvent.click(screen.getByTestId("portfolio2-tile-healthFactor"))
    expect(shown()).toBe("healthFactor")
    fireEvent.click(screen.getByTestId("portfolio2-tile-healthFactor"))
    expect(shown()).toBe("netValue,healthFactor,supplied,borrowed")
    fireEvent.click(screen.getByTestId("portfolio2-net-value"))
    expect(shown()).toBe("netValue")
  })

  it("drops a line that has no figure (no health factor without debt)", () => {
    renderHero(EMPTY)
    expect(shown()).toBe("netValue,supplied,borrowed")
  })

  it("lists the figures in tiles with their line's marker", () => {
    renderHero(EMPTY, { lowestHealthFactor: 1.8, lowestHealthWhere: "Aerodrome Slipstream" })
    const tiles = screen.getByTestId("portfolio2-hero-tiles")
    expect(tiles).toHaveTextContent("Supplied$400.00")
    expect(tiles).toHaveTextContent("Borrowed$100.00")
    expect(tiles).toHaveTextContent("Lowest health factor1.80")
    expect(tiles).toHaveTextContent("Aerodrome Slipstream")
    expect(tiles).toHaveTextContent("Available to borrow$300.00")
  })

  it("waits for the history before drawing", () => {
    render(
      <DisplayPreferencesProvider>
        <PortfolioHero figures={figures()} history={EMPTY} historyPending />
      </DisplayPreferencesProvider>,
    )
    expect(screen.getByTestId("portfolio2-chart-loading")).toBeInTheDocument()
    expect(screen.getByTestId("portfolio2-hero-chart")).toHaveAttribute("aria-busy", "true")
  })
})

// P31: the page follows a detail page's vertical rhythm (borrow/markets/[marketId]): after the hero's chart and its
// ranges, each section starts 48px after the one before, the gap the detail page leaves before About.
describe("Portfolio 2's vertical rhythm", () => {
  const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8")

  it("starts For you and the tabs 48px after the section before, as About follows a detail hero", () => {
    expect(read("../../borrow/markets/[marketId]/pool-detail-client.tsx")).toContain(
      '<PoolHero detail={detail} hideIdentity className="mb-12" />',
    )
    const client = read("../portfolio-2-client.tsx")
    expect(client).toContain('<div className="min-w-0 space-y-12 lg:col-start-1 lg:row-start-1">')
    // The hero, For you and the tabs are the column's own sections: For you no longer hangs 18px under the hero.
    expect(client).not.toContain("space-y-[18px]")
    // P14 retired the switch link: the page ends on Learn.
    expect(client).not.toContain("PortfolioSwitchLink")
  })

  // The chart stays compact; Hot markets keeps its large rows beside it, and Activity's flat rows (V27) open on the
  // action's small round icon.
  it("draws the rail beside the compact chart: large Hot markets rows, compact Activity rows", () => {
    expect(read("../portfolio-rail.tsx")).toContain('<HotMarketsCard rowSize="large" />')
    expect(read("../activity-rail.tsx")).not.toContain('rowSize="large"')
  })

  it("puts the rail beside the chart from the top, its extra height under Learn as a detail page's sidebar", () => {
    expect(read("../../borrow/_detail/ui/DetailPageFrame.tsx")).toContain("lg:grid-rows-[auto_1fr]")
    expect(read("../portfolio-2-client.tsx")).toContain(
      '<div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-x-12">',
    )
  })
})
