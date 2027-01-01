import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import {
  AskAIPriceChart,
  cleanPriceSeries,
  rangeChangePct,
  type AskAIPriceChartData,
} from "../components/ask-ai-price-chart"

afterEach(cleanup)

const DAY = 86_400_000
const START = Date.UTC(2026, 10, 22)
const line = (from: number, to: number, count = 31) =>
  Array.from({ length: count }, (_, i) => ({ t: START + i * DAY, v: from + ((to - from) * i) / (count - 1) }))

/** The backend's `price_chart` widget, as the contract gives it. */
const eth: AskAIPriceChartData = {
  type: "price_chart",
  range: "30D",
  currency: "usd",
  asOf: START + 30 * DAY,
  series: [
    { symbol: "ETH", name: "Ethereum", coingeckoId: "ethereum", tradingViewSymbol: "BINANCE:ETHUSDT", points: line(3000, 3300) },
  ],
}

describe("Ask AI price chart", () => {
  it("draws one asset in dollars, with its change over the range, the TradingView link and the source", () => {
    render(<AskAIPriceChart widget={eth} />)
    const chart = screen.getByTestId("ask-ai-price-chart")
    expect(chart).toHaveAttribute("data-range", "30D")
    expect(screen.getByRole("heading", { name: "ETH price" })).toBeInTheDocument()
    // Last price and +10% (3000 → 3300).
    expect(within(chart).getByText("$3,300.00")).toBeInTheDocument()
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+10.00%")
    expect(screen.getByTestId("ask-ai-price-change").className).toContain("text-success")
    const link = screen.getByRole("link", { name: /Open in TradingView/ })
    expect(link).toHaveAttribute("href", "https://www.tradingview.com/chart/?symbol=BINANCE%3AETHUSDT")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link.getAttribute("rel")).toContain("noopener")
    expect(screen.getByText("Data: CoinGecko")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "ETH price over 30D" })).toBeInTheDocument()
    // Dollar axis labels.
    expect(within(screen.getByTestId("ask-ai-price-axis")).getAllByText(/^\$/).length).toBeGreaterThan(0)
  })

  it("draws a market's utilization in percent, its change in points, from Avana, with no TradingView link", () => {
    const usdc: AskAIPriceChartData = {
      ...eth,
      metric: "utilization",
      series: [{ symbol: "USDC", name: "USDC", coingeckoId: "", tradingViewSymbol: null, points: [...line(33.8, 35.9), { t: START - DAY, v: 0 }], source: "Avana" }],
    }
    render(<AskAIPriceChart widget={usdc} />)
    const chart = screen.getByTestId("ask-ai-price-chart")
    expect(screen.getByRole("heading", { name: "USDC utilization" })).toBeInTheDocument()
    expect(within(chart).getByText("35.90%")).toBeInTheDocument()
    // A 0% day stays on the line: the change is from it (0 → 35.90).
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+35.90 pp")
    expect(screen.getByText("Data: Avana")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "USDC utilization over 30D" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Open in TradingView/ })).toBeNull()
    expect(within(screen.getByTestId("ask-ai-price-axis")).getAllByText(/%$/).length).toBeGreaterThan(0)
  })
})

describe("price chart helpers", () => {
  it("keeps clean series only: finite positive points in time order, at most three", () => {
    const messy = [
      { ...eth.series[0]!, points: [{ t: START + DAY, v: 2 }, { t: START, v: 1 }, { t: Number.NaN, v: 3 }, { t: START + 2 * DAY, v: 0 }] },
      { ...eth.series[0]!, symbol: "ONE", points: [{ t: START, v: 1 }] },
      ...Array.from({ length: 4 }, (_, i) => ({ ...eth.series[0]!, symbol: `S${i}` })),
    ]
    const clean = cleanPriceSeries(messy)
    expect(clean).toHaveLength(3)
    expect(clean[0]!.points.map((p) => p.v)).toEqual([1, 2])
    expect(clean.map((s) => s.symbol)).not.toContain("ONE")
  })

  it("measures the change first to last", () => {
    expect(rangeChangePct([{ v: 200 }, { v: 150 }])).toBe(-25)
    expect(rangeChangePct([])).toBeNull()
  })
})
