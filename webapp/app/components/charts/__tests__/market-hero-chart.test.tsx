import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MarketHeroChart } from "../market-hero-chart"
import { setActiveCurrency } from "@/app/lib/currency/active-rate"
import { formatChartValue } from "../format"
import type { ChartFeed } from "../types"

const currencyRef = { current: "USD" as string }

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: currencyRef.current, language: "EN" }),
}))

// The area chart / range selector are SVG-heavy and irrelevant to the headline
// conversion under test; stub them so the test isolates the resting headline.
vi.mock("../hero-area-chart", () => ({ HeroAreaChart: () => null }))
vi.mock("../chart-range-selector", () => ({ ChartRangeSelector: () => null }))
afterEach(cleanup)

const tip = 312_400_000

const feed: ChartFeed = {
  headlineValue: "$312.4M",
  headlineDelta: "$1.0M (0.32%)",
  deltaTone: "positive",
  rangeData: {
    "1D": [{ time: 0, value: tip, label: "" }],
    "1W": [{ time: 0, value: tip, label: "" }],
    "1M": [{ time: 0, value: tip, label: "" }],
    "3M": [{ time: 0, value: tip, label: "" }],
    "1Y": [{ time: 0, value: tip, label: "" }],
    All: [{ time: 0, value: tip, label: "" }],
  },
  valueFormat: "usdCompact",
}

describe("MarketHeroChart headline currency conversion", () => {
  it("shows the tip value formatted for the active currency in USD", () => {
    currencyRef.current = "USD"
    setActiveCurrency("USD")
    const { getByText } = render(<MarketHeroChart feed={feed} />)
    expect(getByText(formatChartValue("usdCompact", tip))).toBeInTheDocument()
  })

  it("re-denominates the resting headline so it no longer mixes currencies with the delta", () => {
    currencyRef.current = "EUR"
    setActiveCurrency("EUR")
    const { getByText, queryByText } = render(<MarketHeroChart feed={feed} />)
    expect(getByText(formatChartValue("usdCompact", tip))).toBeInTheDocument()
    expect(queryByText("$312.4M")).toBeNull()
    expect(queryByText("$312.40M")).toBeNull()
    setActiveCurrency("USD")
  })
})


describe("zero-baseline market history", () => {
  it("shows the absolute gain without inventing a percentage", () => {
    const points = [{ time: 0, value: 0, label: "Start" }, { time: 1, value: 1_400_000, label: "Now" }]
    const rangeData = Object.fromEntries(Object.keys(feed.rangeData).map((key) => [key, points])) as ChartFeed["rangeData"]
    setActiveCurrency("USD")
    const { getByText, queryByText } = render(<MarketHeroChart feed={{ ...feed, rangeData }} />)
    expect(getByText(formatChartValue("usdCompact", 1_400_000), { selector: "span.tabular-nums > span" })).toBeInTheDocument()
    expect(queryByText(/\(0\.00%\)/)).toBeNull()
  })
})

describe("empty state", () => {
  it("shows the empty message over the chart in place of the series", () => {
    currencyRef.current = "USD"
    setActiveCurrency("USD")
    const { getByText, queryByText } = render(<MarketHeroChart feed={feed} emptyMessage="No position in this market" />)
    expect(getByText("No position in this market")).toBeInTheDocument()
    expect(queryByText("Not enough history for this range")).toBeNull()
  })

  // B18: a Spoke nothing was borrowed from read "$0.00 ▲ $0.00" over a flat line on a $0–$6 axis.
  it("shows the empty state, and no change, for a line that is zero all along", () => {
    const points = [{ time: 0, value: 0, label: "Start" }, { time: 1, value: 0, label: "Now" }]
    const rangeData = Object.fromEntries(Object.keys(feed.rangeData).map((key) => [key, points])) as ChartFeed["rangeData"]
    setActiveCurrency("USD")
    const { getByText, queryByText } = render(<MarketHeroChart feed={{ ...feed, rangeData }} />)
    expect(getByText("No data available yet.")).toBeInTheDocument()
    expect(queryByText(/▲|▼/)).toBeNull()
  })
})

describe("loading look", () => {
  it("keeps the detail pages' wave by default", () => {
    const { getByTestId, queryByTestId } = render(<MarketHeroChart feed={feed} loading />)
    expect(getByTestId("chart-skeleton")).toBeInTheDocument()
    expect(queryByTestId("hero-chart-pending")).toBeNull()
  })

  // Josue (21 Dec 2026): the Portfolio's refresh showed a fake wave, then the wallet's chart.
  it("draws calm skeleton bars for the plot and the change line with the skeleton look", () => {
    const { getByTestId, queryByTestId } = render(<MarketHeroChart feed={feed} loading loadingLook="skeleton" />)
    expect(queryByTestId("chart-skeleton")).toBeNull()
    expect(getByTestId("hero-chart-pending")).toBeInTheDocument()
    expect(getByTestId("hero-delta-pending")).toBeInTheDocument()
  })
})
