import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChartFeed } from "@/app/components/charts/types"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ComboSeries } from "../chart/combo-chart-model"
import { PortfolioHero, type PortfolioFigures } from "../portfolio-hero"

const chart = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))

vi.mock("@/app/components/charts/market-hero-chart", () => ({
  MarketHeroChart: (props: Record<string, unknown>) => {
    chart.props = props
    return <div data-testid="market-hero-chart" />
  },
}))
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
  chart.props = null
})

describe("Portfolio 2 hero", () => {
  // P18: the detail pages' hero chart (hover readout, axis labels, range pills), fed with the portfolio's lines.
  it("feeds the detail pages' chart the net value, ending on today's figure, with the Net APY beside its change", () => {
    const now = Date.now()
    renderHero({ ...EMPTY, netValue: [{ time: now - 2 * DAY, value: 1_000, label: "" }] })
    expect(screen.getByTestId("market-hero-chart")).toBeInTheDocument()
    const feed = chart.props?.feed as ChartFeed
    expect(feed.valueFormat).toBe("usd")
    expect(feed.rangeData["1D"].at(-1)?.value).toBe(1_100)
    expect(feed.headlineMeta).toBe("Net APY 2.23%")
    expect(chart.props?.defaultRange).toBe("1D")
  })

  // P24: this chart only drops the value axis, the dates and the value pill; the ranges, the metric tabs and the hover
  // readout stay (the detail pages' charts keep their axes: components/charts/__tests__/hero-chart-axes.test.tsx).
  it("draws its chart without the value axis, the dates or the value pill", () => {
    renderHero(EMPTY)
    expect(chart.props?.showAxes).toBe(false)
    expect(chart.props?.showRangeSelector).not.toBe(false)
    expect(chart.props?.metricTabs).toEqual(["Net value", "Supplied", "Borrowed"])
  })

  it("switches lines with the chart's own metric tabs, offering the health factor only with debt", () => {
    renderHero(EMPTY)
    expect(chart.props?.metricTabs).toEqual(["Net value", "Supplied", "Borrowed"])
    cleanup()
    renderHero(EMPTY, { lowestHealthFactor: 1.95 })
    expect(chart.props?.metricTabs).toEqual(["Net value", "Supplied", "Borrowed", "Health factor"])
  })

  it("draws a line with no history flat at today's figure", () => {
    renderHero(EMPTY)
    const feed = chart.props?.feed as ChartFeed
    expect(feed.rangeData["1M"].map((entry) => entry.value)).toEqual([1_100, 1_100])
  })

  it("greets by the time of day", () => {
    renderHero(EMPTY)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Good (morning|afternoon|evening)$/)
  })

  // P25: the greeting is a small muted label, the balance the one large figure under it.
  it("keeps the greeting small and muted over the balance, the page's one large figure", () => {
    renderHero(EMPTY)
    const greeting = screen.getByRole("heading", { level: 1 })
    expect(greeting.className).toContain("text-[14px]")
    expect(greeting.className).toContain("text-muted-foreground")
    expect(chart.props?.balanceVariant).toBe("hero")
  })

  // P26: the four figures under the chart are gone; the chart's own tabs show them, and For you takes the slot.
  it("draws no figure strip under the chart", () => {
    renderHero(EMPTY)
    expect(screen.queryByText("Lowest health factor")).toBeNull()
    expect(screen.queryByText("Available to borrow")).toBeNull()
  })
})
