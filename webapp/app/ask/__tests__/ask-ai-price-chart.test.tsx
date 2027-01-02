import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AskAIPriceChart,
  cleanPriceSeries,
  loadPriceRange,
  rangeChangePct,
  timeTicks,
  type AskAIPriceChartData,
} from "../components/ask-ai-price-chart"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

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
    expect(screen.getByRole("img", { name: "ETH price over 1M" })).toBeInTheDocument()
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
    expect(screen.getByRole("img", { name: "USDC utilization over 1M" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Open in TradingView/ })).toBeNull()
    expect(within(screen.getByTestId("ask-ai-price-axis")).getAllByText(/%$/).length).toBeGreaterThan(0)
  })
})

describe("Ask AI price chart range tabs", () => {
  const answer = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response)

  it("show the app's range tabs, the answer's range chosen, and redraw at a tab's range with its own change", async () => {
    // The week's line ends where the month's does, at $3,300.
    const week = line(3300 / 1.05, 3300, 8).map((point, i) => ({ t: START + (23 + i) * DAY, v: point.v }))
    const read = vi.fn(() => answer({ range: "7D", series: [{ symbol: "ETH", points: week, source: "DefiLlama" }] }))
    vi.stubGlobal("fetch", read)
    render(<AskAIPriceChart widget={eth} />)
    const tabs = screen.getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["1D", "1W", "1M", "3M", "1Y"])
    expect(screen.getByRole("tab", { name: "1M" })).toHaveAttribute("aria-selected", "true")
    fireEvent.click(screen.getByRole("tab", { name: "1W" }))
    expect(read).toHaveBeenCalledWith("/api/ask-price-chart?symbols=ETH&range=7D")
    await waitFor(() => expect(screen.getByTestId("ask-ai-price-chart")).toHaveAttribute("data-range", "7D"))
    expect(screen.getByRole("tab", { name: "1W" })).toHaveAttribute("aria-selected", "true")
    // $3,300 is +5% on the week, and the footer names the new line's source.
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+5.00%")
    expect(screen.getByText("Data: DefiLlama")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "ETH price over 1W" })).toBeInTheDocument()
    // Back to the answer's own range: no read, its own line.
    fireEvent.click(screen.getByRole("tab", { name: "1M" }))
    expect(read).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+10.00%")
  })

  it("show the same latest price on every tab, each with its own change", async () => {
    const HOUR = DAY / 24
    // Its own token, so no range another test read is reused.
    const month = { ...eth, series: [{ ...eth.series[0]!, symbol: "WETH", coingeckoId: "weth", points: line(3000, 3300) }] }
    // The week's line ends an hour later, at $3,310: that is the latest price, on both tabs.
    const week = Array.from({ length: 8 }, (_, i) => ({ t: START + (23 + i) * DAY + HOUR, v: 3100 + (210 * i) / 7 }))
    vi.stubGlobal("fetch", vi.fn(() => answer({ range: "7D", series: [{ symbol: "WETH", points: week }] })))
    render(<AskAIPriceChart widget={month} />)
    const chart = () => screen.getByTestId("ask-ai-price-chart")
    expect(within(chart()).getByText("$3,300.00")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("tab", { name: "1W" }))
    await waitFor(() => expect(chart()).toHaveAttribute("data-range", "7D"))
    expect(within(chart()).getByText("$3,310.00")).toBeInTheDocument()
    // 3100 → 3310 on the week.
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+6.77%")
    fireEvent.click(screen.getByRole("tab", { name: "1M" }))
    expect(within(chart()).getByText("$3,310.00")).toBeInTheDocument()
    // 3000 → 3310 on the month.
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+10.33%")
  })

  it("take a range's tab away when its lines are not there, and keep the chart as it was", async () => {
    vi.stubGlobal("fetch", vi.fn(() => answer({ error: "no history" }, false)))
    render(<AskAIPriceChart widget={eth} />)
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "1Y" }))
    })
    await waitFor(() => expect(screen.queryByRole("tab", { name: "1Y" })).toBeNull())
    expect(screen.getByTestId("ask-ai-price-chart")).toHaveAttribute("data-range", "30D")
    expect(screen.getByTestId("ask-ai-price-change")).toHaveTextContent("+10.00%")
  })

  it("keeps a utilization line at its one range, with no tabs", () => {
    const usdc: AskAIPriceChartData = { ...eth, metric: "utilization", series: [{ ...eth.series[0]!, symbol: "USDC", coingeckoId: "", source: "Avana" }] }
    render(<AskAIPriceChart widget={usdc} />)
    expect(screen.queryAllByRole("tab")).toHaveLength(0)
    // Named as the app's range tabs name it.
    expect(screen.getByText("1M")).toBeInTheDocument()
  })

  it("reads a range once, and never keeps a line that is missing or short", async () => {
    const read = vi.fn(() => answer({ series: [{ symbol: "BTC", points: [{ t: 1, v: 1 }] }] }))
    const btc = [{ ...eth.series[0]!, symbol: "BTC" }]
    expect(await loadPriceRange(btc, "90D", read)).toBeNull()
    expect(await loadPriceRange(btc, "90D", read)).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
    const good = vi.fn(() => answer({ series: [{ symbol: "BTC", points: line(1, 2, 5) }] }))
    expect(await loadPriceRange(btc, "1D", good)).toHaveLength(1)
    await loadPriceRange(btc, "1D", good)
    expect(good).toHaveBeenCalledTimes(1)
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

  it("labels a day axis on midnights the same number of days apart", () => {
    // A week from mid-afternoon to mid-afternoon: split evenly in time its dates skipped one day, then two.
    const from = new Date(2026, 11, 25, 15, 30).getTime()
    const to = from + 7 * DAY
    for (const count of [3, 5]) {
      const ticks = timeTicks(from, to, count, true)
      expect(ticks.length).toBeGreaterThanOrEqual(2)
      expect(ticks.every((tick) => tick >= from && tick <= to)).toBe(true)
      expect(ticks.every((tick) => new Date(tick).getHours() === 0 && new Date(tick).getMinutes() === 0)).toBe(true)
      const gaps = ticks.slice(1).map((tick, i) => Math.round((tick - ticks[i]!) / DAY))
      expect(new Set(gaps).size).toBe(1)
    }
    // Any other axis keeps its times spread evenly, first to last.
    expect(timeTicks(0, 100, 5, false)).toEqual([0, 25, 50, 75, 100])
  })

  it("measures the change first to last", () => {
    expect(rangeChangePct([{ v: 200 }, { v: 150 }])).toBe(-25)
    expect(rangeChangePct([])).toBeNull()
  })
})
