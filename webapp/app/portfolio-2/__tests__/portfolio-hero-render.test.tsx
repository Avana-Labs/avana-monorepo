import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChartFeed } from "@/app/components/charts/types"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import type { ComboSeries } from "../chart/combo-chart-model"
import type { ReactElement, ReactNode } from "react"
import {
  DETAIL_HERO_BALANCE_CLASS,
  DETAIL_HERO_CHART_HEIGHT,
  PORTFOLIO_HERO_CHART_HEIGHT,
  PortfolioHero,
  type PortfolioFigures,
} from "../portfolio-hero"

const chart = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))

vi.mock("@/app/components/charts/market-hero-chart", () => ({
  MarketHeroChart: (props: Record<string, unknown>) => {
    chart.props = props
    return <div data-testid="market-hero-chart">{props.asideTitle as ReactNode}</div>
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

  // P24: this chart only drops the value axis, the dates and the value pill; the ranges, the metric tabs and the hover
  // readout stay (the detail pages' charts keep their axes: components/charts/__tests__/hero-chart-axes.test.tsx).
  it("draws its chart without the value axis, the dates or the value pill", () => {
    renderHero(EMPTY)
    expect(chart.props?.showAxes).toBe(false)
    expect(chart.props?.showRangeSelector).not.toBe(false)
    expect(chart.props?.metricTabs).toEqual(["Net value", "Deposited", "Borrowed"])
  })

  // 21 Dec (Josue: four lines, three tabs): Health joins the tabs while the dashed health factor line draws, and each
  // tab carries its line's mark, a dot in the line's colour or the health factor's dash.
  it("switches lines with the chart's own metric tabs, Health only with debt, each tab marked as its line", () => {
    renderHero(EMPTY)
    expect(chart.props?.metricTabs).toEqual(["Net value", "Deposited", "Borrowed"])
    cleanup()
    renderHero(EMPTY, { lowestHealthFactor: 1.95 })
    expect(chart.props?.metricTabs).toEqual(["Net value", "Deposited", "Borrowed", "Health"])
    const marks = chart.props?.metricTabMarks as Record<string, ReactElement>
    cleanup()
    const view = render(<>{Object.values(marks)}</>)
    const drawn = Array.from(view.container.querySelectorAll<HTMLElement>("[data-line-mark]"))
    expect(drawn.map((mark) => mark.getAttribute("data-line-mark"))).toEqual(["netValue", "supplied", "borrowed", "healthFactor"])
    expect(drawn[1]!.style.background).toBe("rgb(139, 92, 246)")
    expect(drawn[3]!.className).toContain("border-dashed")
  })

  it("draws every line in one combined plot, and a tab shows only its line until tapped again", () => {
    renderHero(EMPTY, { lowestHealthFactor: 1.8 })
    const plot = () => {
      const renderPlot = chart.props?.renderPlot as (p: Record<string, unknown>) => ReactElement
      cleanup()
      return render(renderPlot({ range: "1M", height: 226, footerInset: 50, onScrub: () => {} }))
    }
    const shown = () => plot().getByTestId("portfolio2-combo-chart").getAttribute("data-shown")
    const onTab = () => chart.props?.onMetricTabChange as (label: string) => void
    expect(chart.props?.activeMetricTab).toBe("")
    expect(shown()).toBe("netValue,healthFactor,supplied,borrowed")
    renderHero(EMPTY, { lowestHealthFactor: 1.8 })
    act(() => onTab()("Deposited"))
    expect(chart.props?.activeMetricTab).toBe("Deposited")
    act(() => onTab()("Deposited"))
    expect(chart.props?.activeMetricTab).toBe("")
    act(() => onTab()("Health"))
    expect(chart.props?.activeMetricTab).toBe("Health")
    expect(shown()).toBe("healthFactor")
  })

  it("drops the health factor line without debt", () => {
    renderHero(EMPTY)
    const renderPlot = chart.props?.renderPlot as (p: Record<string, unknown>) => ReactElement
    cleanup()
    const view = render(renderPlot({ range: "1M", height: 226, footerInset: 0, onScrub: () => {} }))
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

  // UX22 (Josue, 5 Dec): the greeting is titled as For you is. The balance under it is the stat figure, one notch over
  // the tab figures' 20px (24px, C30).
  it("titles the greeting as For you, over the balance at a stat figure's size", () => {
    renderHero(EMPTY)
    const greeting = screen.getByRole("heading", { level: 1 })
    expect(greeting.className).toContain(SECTION_TITLE_CLASS)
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
    expect(PORTFOLIO_HERO_CHART_HEIGHT).toBeGreaterThan(160)
    expect(PORTFOLIO_HERO_CHART_HEIGHT).toBeLessThan(DETAIL_HERO_CHART_HEIGHT)
    expect(chart.props?.showAxes).toBe(false)
    // The line tabs and ranges sit over the chart's fading foot.
    expect(chart.props?.controlsOverChart).toBe(true)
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

  it("shows the health factor while something is owed", () => {
    const view = renderSummary({ lowestHealthFactor: 1.95 })
    expect(view.getByTestId("portfolio2-hero-summary")).toHaveTextContent("Health1.95")
  })
})

// P31: the page follows a detail page's vertical rhythm (borrow/collateral/[marketId]): after the hero's chart and its
// ranges, each section starts 48px after the one before, the gap the detail page leaves before About.
describe("Portfolio 2's vertical rhythm", () => {
  const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8")

  it("starts For you and the tabs 48px after the section before, as About follows a detail hero", () => {
    expect(read("../../borrow/collateral/[marketId]/pool-detail-client.tsx")).toContain(
      '<PoolHero detail={detail} hideIdentity className="mb-12" />',
    )
    const client = read("../portfolio-2-client.tsx")
    // 32px either side of the lines between the hero, For you and the tabs (Josue, 22 Dec).
    expect(client).toContain('<div className="min-w-0 space-y-8 lg:col-start-1 lg:row-start-1">')
    expect(client.match(/data-testid="portfolio2-divider"/g)).toHaveLength(2)
    // The hero, For you and the tabs are the column's own sections: For you no longer hangs 18px under the hero.
    expect(client).not.toContain("space-y-[18px]")
    // P14 retired the switch link: the page ends on Learn.
    expect(client).not.toContain("PortfolioSwitchLink")
  })

  // The chart stays compact; Hot markets keeps its large rows beside it, and Activity's flat rows (V27) open on the
  // action's small round icon. 21 Dec (Josue): neither sits in a gray panel; only For you does.
  it("draws the rail beside the compact chart: large Hot markets rows, compact Activity rows", () => {
    expect(read("../portfolio-rail.tsx")).toContain('<HotMarketsCard rowSize="large" panel />')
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
