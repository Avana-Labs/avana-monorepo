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
const shownRanges = vi.hoisted(() => ({ value: [] as readonly string[] }))
vi.mock("../chart-range-selector", () => ({
  ChartRangeSelector: ({ ranges }: { ranges: readonly string[] }) => {
    shownRanges.value = ranges
    return null
  },
}))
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

  // A Spoke nothing was borrowed from read "$0.00 ▲ $0.00" over a flat line on a $0–$6 axis.
  it("shows the empty state, and no change, for a line that is zero all along", () => {
    const points = [{ time: 0, value: 0, label: "Start" }, { time: 1, value: 0, label: "Now" }]
    const rangeData = Object.fromEntries(Object.keys(feed.rangeData).map((key) => [key, points])) as ChartFeed["rangeData"]
    setActiveCurrency("USD")
    const { getByText, queryByText } = render(<MarketHeroChart feed={{ ...feed, rangeData }} />)
    expect(getByText("No data available yet.")).toBeInTheDocument()
    expect(queryByText(/▲|▼/)).toBeNull()
  })
})

describe("a chart showing every range", () => {
  it("leaves out a 1D with no day of points while a longer range has a line", () => {
    const line = [{ time: 0, value: 1, label: "Dec 25" }, { time: 86_400_000, value: 2, label: "Dec 26" }]
    const rangeData = { ...feed.rangeData, "1D": [], "1W": line, "1M": line }
    render(<MarketHeroChart feed={{ ...feed, rangeData }} showEmptyRanges />)
    expect(shownRanges.value).not.toContain("1D")
    expect(shownRanges.value).toContain("1W")
    cleanup()
    const hours = [{ time: 0, value: 1, label: "9:00 AM" }, { time: 3_600_000, value: 2, label: "10:00 AM" }]
    render(<MarketHeroChart feed={{ ...feed, rangeData: { ...rangeData, "1D": hours } }} showEmptyRanges />)
    expect(shownRanges.value).toContain("1D")
  })
})
