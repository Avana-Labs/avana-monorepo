import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChartFeed } from "@/app/components/charts/types"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { ComboSeries } from "../chart/combo-chart-model"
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

  it("draws its lines in its own chart, with the overview beside it", () => {
    renderHero(EMPTY, {}, {})
    expect(chart.props?.height).toBe(300)
    expect(chart.props?.balanceVariant).toBe("strong")
    expect(chart.props?.asideLabel).toBe("Balance")
    expect(chart.props?.aside).toBeDefined()
    expect(typeof chart.props?.renderPlot).toBe("function")
    expect(chart.props?.metricTabs).toBeUndefined()
  })

  it("draws Balance, Deposited, Borrowed and Health Factor in one chart, each ending on today's figure", () => {
    const now = Date.now()
    renderHero(
      {
        ...EMPTY,
        netValue: [{ time: now - 2 * DAY, value: 1_000, label: "" }],
        supplied: [{ time: now - 2 * DAY, value: 350, label: "" }],
        borrowed: [{ time: now - 2 * DAY, value: 80, label: "" }],
        healthFactor: [{ time: now - 2 * DAY, value: 2.1, label: "" }],
      },
      { lowestHealthFactor: 1.9 },
    )
    const renderPlot = chart.props?.renderPlot as (args: { range: string; onScrub: () => void }) => {
      props: { lines: Array<{ label: string; points: Array<{ value: number }> }> }
    }
    const { lines } = renderPlot({ range: "1D", onScrub: () => undefined }).props
    expect(lines.map((line) => line.label)).toEqual(["Balance", "Deposited", "Borrowed", "Health Factor"])
    expect(lines.map((line) => line.points.at(-1)?.value)).toEqual([1_100, 400, 100, 1.9])
  })

  it("shows the known net value while only the chart's history loads", () => {
    renderHero(EMPTY, {}, { historyPending: true })
    expect(chart.props?.loading).toBe(true)
    expect(chart.props?.valuePending).toBe(false)
  })

  it("puts the wallet's own mark before the greeting", () => {
    renderHero(EMPTY)
    const greeting = screen.getByTestId("portfolio2-greeting")
    expect(greeting.querySelector("[data-testid=wallet-avatar]")).not.toBeNull()
  })
})
