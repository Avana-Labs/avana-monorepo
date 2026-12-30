import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChartFeed } from "@/app/components/charts/types"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ComboSeries } from "../chart/combo-chart-model"
import type { ReactElement } from "react"
import {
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
  // The detail pages' hero chart (hover readout, axis labels, range pills), fed with the portfolio's lines.
  // No Net APY tag beside the change.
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

  it("drops the health factor line without debt", () => {
    renderHero(EMPTY)
    const renderPlot = chart.props?.renderPlot as (p: Record<string, unknown>) => ReactElement
    cleanup()
    const view = render(renderPlot({ range: "1M", height: 190, onScrub: () => {} }))
    expect(view.getByTestId("portfolio2-combo-chart").getAttribute("data-shown")).toBe("netValue,supplied,borrowed")
  })

  function renderSummary(overrides: Partial<PortfolioFigures> = {}) {
    renderHero(EMPTY, overrides)
    const aside = chart.props?.aside as ReactElement
    cleanup()
    return render(<DisplayPreferencesProvider>{aside}</DisplayPreferencesProvider>)
  }

  it("shows the known net value while only the chart's history loads", () => {
    renderHero(EMPTY, {}, { historyPending: true })
    expect(chart.props?.loading).toBe(true)
    expect(chart.props?.valuePending).toBe(false)
  })

  it("shows the health factor while something is owed", () => {
    const view = renderSummary({ lowestHealthFactor: 1.95 })
    expect(view.getByTestId("portfolio2-hero-summary")).toHaveTextContent("Health1.95")
  })

  it("names the Umbrella stake the net value counts, and nothing without one", () => {
    expect(renderSummary({ stakedUsd: 247.48 }).getByTestId("portfolio2-hero-summary")).toHaveTextContent(
      /Deposited\$400\.00.*Staked\$247\.48.*Borrowed\$100\.00/,
    )
    cleanup()
    expect(renderSummary({ stakedUsd: 0 }).getByTestId("portfolio2-hero-summary")).not.toHaveTextContent("Staked")
  })
})
