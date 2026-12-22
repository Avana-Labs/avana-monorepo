import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import {
  AskAIPriceChart,
  cleanPriceSeries,
  rangeChangePct,
  seriesColors,
  tradingViewHref,
  type AskAIPriceChartData,
} from "../components/ask-ai-price-chart"
import { AskAiRunCards } from "../components/ask-ai-run-cards"
import type { AskAiRun } from "@/convex/lib/askAI/modeRun"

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

const compare: AskAIPriceChartData = {
  ...eth,
  range: "90D",
  series: [
    { symbol: "BTC", name: "Bitcoin", coingeckoId: "bitcoin", tradingViewSymbol: "BINANCE:BTCUSDT", points: line(100_000, 95_000) },
    { symbol: "ETH", name: "Ethereum", coingeckoId: "ethereum", tradingViewSymbol: null, points: line(3000, 3300) },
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

  it("compares several assets by % change, one coloured line and legend entry each", () => {
    const { container } = render(<AskAIPriceChart widget={compare} />)
    expect(screen.getByRole("heading", { name: "BTC · ETH" })).toBeInTheDocument()
    const legend = screen.getAllByTestId("ask-ai-price-legend")
    expect(legend).toHaveLength(2)
    const changes = screen.getAllByTestId("ask-ai-price-change").map((el) => el.textContent)
    expect(changes).toEqual(["−5.00%", "+10.00%"])
    // The axis reads in %, not dollars.
    const axis = within(screen.getByTestId("ask-ai-price-axis"))
    expect(axis.getAllByText(/%$/).length).toBeGreaterThan(0)
    expect(axis.queryAllByText(/^\$/)).toHaveLength(0)
    // One stroke per asset, in its colour (BTC orange, ETH indigo).
    const strokes = Array.from(container.querySelectorAll("path[fill='none']")).map((p) => p.getAttribute("stroke"))
    expect(strokes).toEqual(["#F7931A", "#627EEA"])
    // Only the asset with a TradingView symbol gets a link.
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["BTC ↗"])
  })

  it("follows the pointer: the readout shows the hovered day's figures", () => {
    render(<AskAIPriceChart widget={eth} />)
    const plot = screen.getByRole("img", { name: "ETH price over 30D" }).parentElement!
    plot.getBoundingClientRect = () => ({ left: 0, width: 640, top: 0, height: 220, right: 640, bottom: 220, x: 0, y: 0, toJSON() {} })
    // The plot's left edge is the range's first day: $3,000, +0%.
    fireEvent.pointerMove(plot, { clientX: 0 })
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+0.00%")
    expect(screen.getByText("$3,000.00")).toBeInTheDocument()
    fireEvent.pointerLeave(plot)
    expect(screen.getByText("$3,300.00")).toBeInTheDocument()
  })

  it("draws nothing for a widget without two usable points", () => {
    const { container } = render(
      <AskAIPriceChart widget={{ ...eth, series: [{ ...eth.series[0]!, points: [{ t: START, v: 3000 }] }] }} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it("renders inside a mode run's cards, loading its code on demand", async () => {
    const run = { mode: "position", narrative: "", widgets: [eth], actions: [] } as unknown as AskAiRun
    render(<AskAiRunCards run={run} />)
    expect(await screen.findByTestId("ask-ai-price-chart")).toBeInTheDocument()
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

  it("gives each line its asset's colour, never the same twice", () => {
    expect(seriesColors(["WBTC", "cbBTC"])).toEqual(["#F7931A", "#0052FF"])
    const [a, b] = seriesColors(["ETH", "WETH"])
    expect(a).toBe("#627EEA")
    expect(b).not.toBe(a)
  })

  it("links only plain exchange symbols to TradingView", () => {
    expect(tradingViewHref("COINBASE:CBBTCUSD")).toBe("https://www.tradingview.com/chart/?symbol=COINBASE%3ACBBTCUSD")
    expect(tradingViewHref(null)).toBeNull()
    expect(tradingViewHref("javascript:alert(1)")).toBeNull()
    expect(tradingViewHref("A B")).toBeNull()
  })

  it("measures the change first to last", () => {
    expect(rangeChangePct([{ v: 200 }, { v: 150 }])).toBe(-25)
    expect(rangeChangePct([])).toBeNull()
  })
})
