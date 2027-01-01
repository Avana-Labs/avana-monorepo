import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { answerChartsFor, marketPoints, portfolioSlices } from "../answer-charts"
import { AskAIAnswerChartCard } from "../components/ask-ai-answer-chart"

afterEach(cleanup)

const portfolio = {
  kind: "portfolio",
  payload: { totals: { lendNetValueUsd: 600, borrowNetValueUsd: 300, loopNetValueUsd: 0, liquidNetValueUsd: 100 } },
}
const markets = {
  kind: "market",
  payload: {
    markets: [
      { name: "GHO", netApyPct: 4.2, suppliedUsd: 1_200_000, maxLtvPct: 80, utilizationPct: 61 },
      { name: "USDC", netApyPct: 3.1, suppliedUsd: 9_400_000, maxLtvPct: 78, utilizationPct: 70 },
      { name: "WETH", netApyPct: 1.9, suppliedUsd: 25_000_000, maxLtvPct: 82, utilizationPct: 44 },
    ],
  },
}

describe("answer charts", () => {
  it("split a portfolio by product from its saved totals, leaving out empty parts", () => {
    expect(portfolioSlices(portfolio.payload)).toEqual([
      { label: "Earn", value: 600 },
      { label: "Borrow", value: 300 },
      { label: "Wallet", value: 100 },
    ])
    const [pie] = answerChartsFor("Show my portfolio split", { financialResults: [portfolio] })
    expect(pie).toMatchObject({ kind: "pie", title: "Portfolio split" })
  })

  it("draw only what the question asks for, and only from saved reads", () => {
    expect(answerChartsFor("What do I hold?", { financialResults: [portfolio, markets] })).toEqual([])
    expect(answerChartsFor("Show my portfolio split", { financialResults: [markets] })).toEqual([])
    expect(answerChartsFor("Show my portfolio split", undefined)).toEqual([])
  })

  it("plot APY against size, and compare two or three markets on a radar", () => {
    expect(marketPoints(markets.payload)[0]).toEqual({ label: "GHO", apy: 4.2, size: 1_200_000, ltv: 80, utilization: 61 })
    const [scatter] = answerChartsFor("Plot APY vs size for these markets", { financialResults: [markets] })
    expect(scatter).toMatchObject({ kind: "scatter", points: [{ label: "GHO", x: 1_200_000, y: 4.2 }, { label: "USDC" }, { label: "WETH" }] })
    const [radar] = answerChartsFor("Radar of GHO, USDC and WETH", { financialResults: [markets] })
    expect(radar).toMatchObject({ kind: "radar", axes: ["APY", "Size", "Max LTV", "Utilization"] })
    expect(radar?.kind === "radar" && radar.series.map((series) => series.label)).toEqual(["GHO", "USDC", "WETH"])
  })

  it("size a Leverage market by its deposits, keep one product per chart, and read 'against' as borrowing", () => {
    const mixed = {
      kind: "market",
      payload: {
        pageRows: true,
        markets: [
          { kind: "loop", name: "USDT / WETH", netApyPct: 15.27, suppliedUsd: 407_740, availableUsd: 9_740_000 },
          { kind: "loop", name: "USDC / WETH", netApyPct: 12.1, availableUsd: 5_000_000 },
          { kind: "earn", name: "USDT", supplyApyPct: 2.4, suppliedUsd: 9_990_000 },
          { kind: "borrow", name: "GHO", borrowApyPct: 5.45, tvlUsd: 188_690 },
        ],
      },
    }
    const points = marketPoints(mixed.payload)
    expect(points.map((point) => point.label)).toEqual(["USDT / WETH", "USDC / WETH"])
    expect(points[0]!.size).toBe(407_740)
    // No deposits given: no size, never the available liquidity.
    expect(points[1]!.size).toBeNull()
    expect(answerChartsFor("What is the Borrow APY for GHO against a USDT/WETH Leverage position?", { financialResults: [markets] })).toEqual([])
  })

  // "ETH price $1,596.52" was drawn as an area chart with no dates beside the reply's own price card.
  it("draw no area chart from a price sparkline that carries no dates", () => {
    const visual = { kind: "price", label: "ETH price", value: "$1,596.52", delta: "+1.00%", points: [1580, 1590, 1596.52] }
    expect(answerChartsFor("ETH price as an area chart", { visual } as never)).toEqual([])
    const dated = { ...visual, timestamps: [1, 2, 3] }
    expect(answerChartsFor("ETH price as an area chart", { visual: dated } as never)).toMatchObject([{ kind: "area", from: "visual" }])
  })

  it("draw an area chart from the saved price series, in place of its line chart", () => {
    const widgets = [{ type: "price_chart", series: [{ symbol: "ETH", points: [{ t: 1, v: 3000 }, { t: 2, v: 3100 }] }] }]
    const [area] = answerChartsFor("ETH price as an area chart", { widgets })
    expect(area).toMatchObject({ kind: "area", from: "price", unit: "usd", points: [{ t: 1, v: 3000 }, { t: 2, v: 3100 }] })
  })

  it("show the pie in the card frame with each part's share and amount, or the share alone when amounts are hidden", () => {
    const [pie] = answerChartsFor("my allocation", { financialResults: [portfolio] })
    const { unmount } = render(<AskAIAnswerChartCard chart={pie!} />)
    const slices = screen.getAllByTestId("ask-ai-pie-slice")
    expect(slices).toHaveLength(3)
    expect(slices[0]).toHaveTextContent("Earn")
    expect(slices[0]).toHaveTextContent("60")
    expect(slices[0]).toHaveTextContent("$600")
    unmount()
    const [hidden] = answerChartsFor("my allocation", { financialResults: [portfolio] }, { hideAmounts: true })
    render(<AskAIAnswerChartCard chart={hidden!} />)
    expect(screen.getAllByTestId("ask-ai-pie-slice")[0]).not.toHaveTextContent("$")
  })

  it("draw scatter and radar charts with their figures listed", () => {
    const [scatter] = answerChartsFor("APY versus size", { financialResults: [markets] })
    const { unmount } = render(<AskAIAnswerChartCard chart={scatter!} />)
    expect(screen.getAllByTestId("ask-ai-scatter-point")).toHaveLength(3)
    unmount()
    const [radar] = answerChartsFor("radar chart", { financialResults: [markets] })
    render(<AskAIAnswerChartCard chart={radar!} />)
    expect(screen.getAllByTestId("ask-ai-radar-series")[0]).toHaveTextContent("GHO")
  })
})
