import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChartFeed } from "@/app/components/charts/types"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ComboSeries } from "../chart/combo-chart-model"
import type { ReactElement } from "react"
import {
  DETAIL_HERO_BALANCE_CLASS,
  DETAIL_HERO_CHART_HEIGHT,
  PORTFOLIO_HERO_CHART_HEIGHT,
  PortfolioGreeting,
  PortfolioHero,
  type PortfolioFigures,
} from "../portfolio-hero"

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

function renderHero(
  history: ComboSeries,
  overrides: Partial<PortfolioFigures> = {},
  pending: { figuresPending?: boolean; historyPending?: boolean } = {},
) {
  return render(
    <DisplayPreferencesProvider>
      <PortfolioGreeting pending={pending.figuresPending || pending.historyPending} />
      <PortfolioHero figures={figures(overrides)} history={history} {...pending} />
    </DisplayPreferencesProvider>,
  )
}

afterEach(() => {
  cleanup()
  chart.props = null
})

describe("Portfolio 2 hero", () => {
  // P18: the detail pages' hero chart (hover readout, axis labels, range pills), fed with the portfolio's lines.
  // UX26 (Josue, 5 Dec): no Net APY tag beside the change.
  it("feeds the detail pages' chart the net value, ending on today's figure, with no Net APY beside its change", () => {
    const now = Date.now()
    renderHero({ ...EMPTY, netValue: [{ time: now - 2 * DAY, value: 1_000, label: "" }] })
    expect(screen.getByTestId("market-hero-chart")).toBeInTheDocument()
    const feed = chart.props?.feed as ChartFeed
    expect(feed.valueFormat).toBe("usd")
    expect(feed.rangeData["1D"].at(-1)?.value).toBe(1_100)
    expect(feed.headlineMeta).toBeUndefined()
    expect(chart.props?.defaultRange).toBe("1D")
  })

  // P24: this chart drops the value axis, the dates and the value pill; the ranges and the hover readout stay.
  // Josue, 24 Dec: no line tabs under it; the summary beside it names the lines.
  it("draws its chart without the value axis, the dates, the value pill or line tabs", () => {
    renderHero(EMPTY, { lowestHealthFactor: 1.95 })
    expect(chart.props?.showAxes).toBe(false)
    expect(chart.props?.showRangeSelector).not.toBe(false)
    expect(chart.props?.metricTabs).toBeUndefined()
  })

  it("draws every line in one combined plot", () => {
    renderHero(EMPTY, { lowestHealthFactor: 1.8 })
    const renderPlot = chart.props?.renderPlot as (p: Record<string, unknown>) => ReactElement
    cleanup()
    const view = render(renderPlot({ range: "1M", height: 190, onScrub: () => {} }))
    expect(view.getByTestId("portfolio2-combo-chart").getAttribute("data-shown")).toBe("netValue,healthFactor,supplied,borrowed")
  })

  it("drops the health factor line without debt", () => {
    renderHero(EMPTY)
    const renderPlot = chart.props?.renderPlot as (p: Record<string, unknown>) => ReactElement
    cleanup()
    const view = render(renderPlot({ range: "1M", height: 190, onScrub: () => {} }))
    expect(view.getByTestId("portfolio2-combo-chart").getAttribute("data-shown")).toBe("netValue,supplied,borrowed")
  })

  it("draws a line with no history flat at today's figure", () => {
    renderHero(EMPTY)
    const feed = chart.props?.feed as ChartFeed
    expect(feed.rangeData["1M"].map((entry) => entry.value)).toEqual([1_100, 1_100])
  })

  // Josue (21 Dec 2026): a refresh painted $0.00, no greeting and a fake wave, then the wallet's figures. Until the
  // figures and the history are both in, every part of the hero is a calm skeleton; then all of it renders at once.
  it("shows one loading frame of calm skeletons until both the figures and the history are in", () => {
    for (const pending of [{ figuresPending: true }, { historyPending: true }]) {
      renderHero(EMPTY, { netValueUsd: 0, suppliedUsd: 0, borrowedUsd: 0, availableToBorrowUsd: 0 }, pending)
      expect(chart.props?.loading).toBe(true)
      expect(chart.props?.loadingLook).toBe("skeleton")
      expect(chart.props?.valuePending).toBe(true)
      const heading = screen.getByRole("heading", { level: 1 })
      expect(heading.querySelector(".skeleton-shimmer")).not.toBeNull()
      cleanup()
    }
    renderHero(EMPTY)
    expect(chart.props?.loading).toBe(false)
    expect(chart.props?.valuePending).toBe(false)
    expect(screen.getByRole("heading", { level: 1 }).querySelector(".skeleton-shimmer")).toBeNull()
  })

  it("greets by the time of day", () => {
    renderHero(EMPTY)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Good (morning|afternoon|evening)$/)
  })

  // The greeting heads the page on its own line, over the named net value (Josue, 24 Dec). The balance under it is the stat figure, one notch over
  // the tab figures' 20px (24px, C30).
  it("heads the page with the greeting, over the named balance at a stat figure's size", () => {
    renderHero(EMPTY)
    const greeting = screen.getByRole("heading", { level: 1 })
    expect(greeting.className).toContain("text-[20px]")
    expect(chart.props?.asideLabel).toBe("Net value")
    expect(chart.props?.balanceVariant).toBe("stat")
  })

  // P31: the detail heroes' chart, read from the Borrow pool hero. With no axis it stays shorter than their 310px.
  // UX13 (Josue, 5 Dec): a little taller than V33's 160px, now that it has the right of the column to itself.
  it("draws a chart shorter than the detail heroes', a little taller than V33's", () => {
    const poolHero = readFileSync(resolve(__dirname, "../../borrow/_detail/pool-sections/PoolHero.tsx"), "utf8")
    expect(poolHero).toContain(`height={${DETAIL_HERO_CHART_HEIGHT}}`)
    expect(poolHero).toContain(`balanceClassName="${DETAIL_HERO_BALANCE_CLASS}"`)
    renderHero(EMPTY)
    expect(chart.props?.height).toBe(PORTFOLIO_HERO_CHART_HEIGHT)
    expect(PORTFOLIO_HERO_CHART_HEIGHT).toBeGreaterThan(120)
    expect(PORTFOLIO_HERO_CHART_HEIGHT).toBeLessThan(DETAIL_HERO_CHART_HEIGHT)
    expect(chart.props?.showAxes).toBe(false)
  })

  // UX13: as Aave Pro's home, the balance and the position on the left and the chart across the rest of the column.
  it("puts the balance and the position summary in a column on the chart's left, the chart uncapped", () => {
    renderHero(EMPTY)
    expect(chart.props?.balanceClassName).toBeUndefined()
    expect(chart.props?.aside).toBeTruthy()
    expect(screen.getByTestId("portfolio2-hero-chart").className).not.toMatch(/max-w-/)
  })

  function renderSummary(overrides: Partial<PortfolioFigures> = {}) {
    renderHero(EMPTY, overrides)
    const aside = chart.props?.aside as ReactElement
    cleanup()
    return render(<DisplayPreferencesProvider>{aside}</DisplayPreferencesProvider>)
  }

  // Josue, 22 Dec 2026: only the chart's lines (Supplied, Borrowed, Health); Net value is the balance above them.
  it("lists only the chart's lines: Supplied, Borrowed and Health", () => {
    const view = renderSummary()
    const summary = view.getByTestId("portfolio2-hero-summary")
    expect(summary).toHaveTextContent("Deposited$400.00")
    expect(summary).toHaveTextContent("Borrowed$100.00")
    expect(summary).toHaveTextContent("Health—")
    expect(summary).not.toHaveTextContent("Available to borrow")
  })

  // Josue, 24 Dec: the summary is the chart's legend, a dot in each line's colour before its name.
  it("marks each row with its line's colour", () => {
    const marks = [...renderSummary().container.querySelectorAll<HTMLElement>("dt [data-line-mark]")]
    expect(marks.map((mark) => mark.dataset.lineMark)).toEqual(["supplied", "borrowed", "healthFactor"])
    expect(marks.map((mark) => mark.style.background)).toEqual(["rgb(139, 92, 246)", "rgb(232, 135, 14)", "rgb(22, 163, 74)"])
  })

  it("shows the health factor while something is owed", () => {
    const view = renderSummary({ lowestHealthFactor: 1.95 })
    expect(view.getByTestId("portfolio2-hero-summary")).toHaveTextContent("Health1.95")
  })
})

// P31: the page follows a detail page's vertical rhythm (borrow/collateral/[marketId]): after the hero's chart and its
// ranges, each section starts 48px after the one before, the gap the detail page leaves before About.
describe("Portfolio 2's vertical rhythm", () => {
  const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8")

  it("gives the greeting the first line alone, then the hero and the tabs, with no line between them", () => {
    expect(read("../../borrow/collateral/[marketId]/pool-detail-client.tsx")).toContain(
      '<PoolHero detail={detail} hideIdentity className="mb-12" />',
    )
    const client = read("../portfolio-2-client.tsx")
    // Outside the grid, so nothing sits beside it and the hero and the rail start on the next line (Josue, 24 Dec).
    expect(client.indexOf("<PortfolioGreeting")).toBeLessThan(client.indexOf('<div className="grid gap-10'))
    // 56px between the hero and the tabs, and no line (Josue, 24 Dec 2026).
    expect(client).toContain('<div className="min-w-0 space-y-14 lg:col-start-1 lg:row-start-1">')
    expect(client).not.toContain("portfolio2-divider")
    // P14 retired the switch link: the page ends on Learn.
    expect(client).not.toContain("PortfolioSwitchLink")
  })

  // Hot markets takes Activity's columns and icon size (Josue, 24 Dec).
  it("draws the rail beside the compact chart: Hot markets and Activity in the same rows", () => {
    expect(read("../portfolio-rail.tsx")).toContain('<HotMarketsCard panel />')
    expect(read("../activity-rail.tsx")).not.toContain("PANEL_SURFACE_CLASS")
    expect(read("../activity-rail.tsx")).not.toContain('rowSize="large"')
  })

  it("puts the rail beside the chart from the top, its extra height under Learn as a detail page's sidebar", () => {
    expect(read("../../borrow/_detail/ui/DetailPageFrame.tsx")).toContain("lg:grid-rows-[auto_1fr]")
    expect(read("../portfolio-2-client.tsx")).toContain(
      '<div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_268px] lg:grid-rows-[auto_1fr] lg:gap-x-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-x-12">',
    )
  })
})
