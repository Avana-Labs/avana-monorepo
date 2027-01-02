import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { answerChartsFor, chartsBesideTables, holdingBars } from "../answer-charts"
import { AskAIAnswerChartCard } from "../components/ask-ai-answer-chart"
import { persistedAssistantParts } from "../ask-ai-page-client"

afterEach(cleanup)

const markets = {
  kind: "market",
  payload: {
    markets: [
      { name: "USDC", netApyPct: 3.1, suppliedUsd: 9_400_000, maxLtvPct: 78, utilizationPct: 70 },
      { name: "GHO", netApyPct: 4.2, suppliedUsd: 1_200_000, maxLtvPct: 80, utilizationPct: 61 },
      { name: "WETH", netApyPct: 1.9, suppliedUsd: 25_000_000, maxLtvPct: 82, utilizationPct: 44 },
    ],
  },
}
const portfolio = {
  kind: "portfolio",
  payload: {
    totals: { lendNetValueUsd: 900, liquidNetValueUsd: 350 },
    lend: [
      { symbol: "USDC", valueUsd: 600 },
      { symbol: "GHO", valueUsd: 300 },
      // A wallet balance the Earn read also lists: counted once, in the wallet.
      { symbol: "WETH", assetId: "weth", state: "available", valueUsd: 250 },
    ],
    borrow: [{ symbol: "GHO", state: "debt", valueUsd: 120 }],
    liquid: [
      { symbol: "WETH", assetId: "weth", valueUsd: 250 },
      { symbol: "USDC", assetId: "usdc", valueUsd: 100 },
    ],
  },
}

describe("bar charts in answers", () => {
  it("draw the figure a chart question names across the markets read, largest first", () => {
    const [apy] = answerChartsFor("Bar chart of these Earn APYs", { financialResults: [markets] })
    expect(apy).toEqual({
      kind: "bar",
      title: "APY",
      unit: "pct",
      bars: [
        { label: "GHO", value: 4.2 },
        { label: "USDC", value: 3.1 },
        { label: "WETH", value: 1.9 },
      ],
    })
    const [size] = answerChartsFor("Graph the TVL of each market", { financialResults: [markets] })
    expect(size).toMatchObject({ title: "Size", unit: "usd", bars: [{ label: "WETH" }, { label: "USDC" }, { label: "GHO" }] })
    expect(answerChartsFor("Chart utilization across markets", { financialResults: [markets] })[0]).toMatchObject({ title: "Utilization" })
  })

  it("draw the rate a question names even beside the word deposit", () => {
    const read = { financialResults: [markets] }
    for (const asked of [
      "Show a bar chart of the deposit APY for every Earn market",
      "Chart the deposit rates of each market",
      "Bar chart of the yield on deposits",
    ])
      expect(answerChartsFor(asked, read)[0], asked).toMatchObject({ kind: "bar", title: "APY", unit: "pct" })
    for (const asked of ["Bar chart of the biggest deposits", "Graph the TVL of each market", "Chart the size of every Earn market"])
      expect(answerChartsFor(asked, read)[0], asked).toMatchObject({ kind: "bar", title: "Size", unit: "usd" })
  })

  it("are asked for in the app's other languages too", () => {
    for (const asked of ["Muéstrame un gráfico de los APY", "Zeig mir ein Diagramm der APYs", "APY 图表", "APYのグラフ", "график APY"])
      expect(answerChartsFor(asked, { financialResults: [markets] })[0], asked).toMatchObject({ kind: "bar", title: "APY" })
  })

  it("draw a portfolio's holdings by asset, a debt left out, a wallet balance counted once", () => {
    expect(holdingBars(portfolio.payload)).toEqual([
      { label: "USDC", value: 700 },
      { label: "GHO", value: 300 },
      { label: "WETH", value: 250 },
    ])
    const [bar] = answerChartsFor("Bar chart of my portfolio", { financialResults: [portfolio, markets] })
    expect(bar).toMatchObject({ kind: "bar", title: "Value", unit: "usd", bars: [{ label: "USDC", value: 700 }, { label: "GHO" }, { label: "WETH" }] })
  })

  it("leave the other chart types theirs, and never stand in for a price line", () => {
    expect(answerChartsFor("Pie chart of my portfolio", { financialResults: [portfolio] })).toMatchObject([{ kind: "pie" }])
    expect(answerChartsFor("Radar chart of these markets", { financialResults: [markets] })).toMatchObject([{ kind: "radar" }])
    const widgets = [{ type: "price_chart", series: [{ symbol: "ETH", points: [{ t: 1, v: 3000 }, { t: 2, v: 3100 }] }] }]
    expect(answerChartsFor("ETH price chart", { financialResults: [markets], widgets })).toEqual([])
    expect(answerChartsFor("What is the GHO Earn APY?", { financialResults: [markets] })).toEqual([])
    const one = { kind: "market", payload: { markets: [markets.payload.markets[0]] } }
    expect(answerChartsFor("Bar chart of USDC's APY", { financialResults: [one] })).toEqual([])
  })

  it("draw a comparison only when the answer shows no table of the same figures", () => {
    const charts = answerChartsFor("Compare GHO, USDC and WETH deposit rates", { financialResults: [markets] })
    expect(charts).toMatchObject([{ kind: "bar", unlessTable: true }])
    expect(chartsBesideTables(charts, true)).toEqual([])
    expect(chartsBesideTables(charts, false)).toEqual([expect.not.objectContaining({ unlessTable: true })])
    // Asked for by name, the chart stays beside a table.
    const named = answerChartsFor("Compare them in a bar chart", { financialResults: [markets] })
    expect(chartsBesideTables(named, true)).toHaveLength(1)
  })

  it("give way to the reply's own table, and stay when the reply has none", () => {
    const table = "Rates:\n\n| Market | APY |\n| --- | --- |\n| GHO | 4.20% |\n| USDC | 3.10% |\n| WETH | 1.90% |"
    const question = "Compare GHO, USDC and WETH deposit rates"
    const saved = { financialResults: [markets] } as Parameters<typeof persistedAssistantParts>[2]
    const charts = (reply: string, asked = question) =>
      persistedAssistantParts("m1", reply, saved, asked).filter((part) => part.type === "data" && part.name === "answer-chart")
    expect(charts(table)).toHaveLength(0)
    expect(charts(table, "Compare GHO, USDC and WETH rates in a bar chart")).toHaveLength(1)
  })

  it("show each row's name with its icon, a bar, and its figure in the card", () => {
    const [bar] = answerChartsFor("bar chart of APYs", { financialResults: [markets] })
    render(<AskAIAnswerChartCard chart={bar!} />)
    expect(screen.getByRole("heading", { name: "APY" })).toBeInTheDocument()
    const rows = screen.getAllByTestId("ask-ai-bar")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("GHO")
    expect(rows[0]).toHaveTextContent("4.20%")
    const fills = screen.getAllByTestId("ask-ai-bar-fill").map((fill) => fill.style.width)
    expect(fills[0]).toBe("100%")
    expect(Number.parseFloat(fills[2]!)).toBeCloseTo((1.9 / 4.2) * 100, 1)
  })

  it("show each holding's share, never its amount, when balances are hidden", () => {
    const [bar] = answerChartsFor("Bar chart of my holdings", { financialResults: [portfolio] }, { hideAmounts: true })
    render(<AskAIAnswerChartCard chart={bar!} />)
    const first = screen.getAllByTestId("ask-ai-bar")[0]!
    expect(first).not.toHaveTextContent("$")
    expect(within(first).getByText(/%$/)).toHaveTextContent("56")
  })
})
