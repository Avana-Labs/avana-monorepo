// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** "Chart USDC utilization over 30 days": the Earn page's utilization line, sent by the asker's tab, drawn as a chart. */
import { describe, expect, it } from "vitest"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { asksUtilizationChart, isPriceChartRequest } from "../../convex/lib/askAI/priceChart"
import { assertPageChartBounds, utilizationChartSummary, utilizationChartWidget } from "../../convex/lib/askAI/utilizationChart"
import { isValidPriceChartWidget } from "../../convex/lib/askAI/widgets"

const DAY = 86_400_000
const chart = { metric: "utilization" as const, symbol: "USDC", range: "30D" as const, points: [{ t: 2 * DAY, v: 35.9 }, { t: DAY, v: 33.8 }, { t: 3 * DAY, v: 31.2 }] }

describe("a utilization chart", () => {
  it("is asked for by a chart or a window of utilization, never a price chart", () => {
    for (const prompt of ["Show me a 30-day chart of USDC utilization", "USDC utilization over the last 90 days", "graph GHO utilisation", "USDC utilization history"])
      expect(asksUtilizationChart(prompt), prompt).toBe(true)
    for (const prompt of ["What is USDC's utilization?", "Chart USDC over 30 days"]) expect(asksUtilizationChart(prompt), prompt).toBe(false)
    expect(isPriceChartRequest("Show me a 30-day chart of USDC utilization")).toBe(false)
    expect(routeAskAITurn("Show me a 30-day chart of USDC utilization").tools).toEqual(["price_chart"])
  })

  it("draws the tab's line in time order, in percent, from Avana", () => {
    const widget = utilizationChartWidget(chart, 4 * DAY)
    expect(widget).toMatchObject({ type: "price_chart", metric: "utilization", range: "30D", series: [{ symbol: "USDC", source: "Avana", tradingViewSymbol: null }] })
    expect(widget.series[0]!.points.map((point) => point.v)).toEqual([33.8, 35.9, 31.2])
    expect(isValidPriceChartWidget(widget)).toBe(true)
    expect(utilizationChartSummary(widget)).toEqual({ metric: "utilization", symbol: "USDC", range: "30D", latestPct: 31.2, changePp: -2.6, lowPct: 31.2, highPct: 35.9 })
  })

  it("takes only a short symbol and 2 to 200 points between 0% and 100%", () => {
    expect(() => assertPageChartBounds(chart)).not.toThrow()
    expect(() => assertPageChartBounds({ ...chart, symbol: "<b>USDC</b>" })).toThrow()
    expect(() => assertPageChartBounds({ ...chart, points: chart.points.slice(0, 1) })).toThrow()
    expect(() => assertPageChartBounds({ ...chart, points: [...chart.points, { t: 4 * DAY, v: 101 }] })).toThrow()
    expect(() => assertPageChartBounds({ ...chart, points: Array.from({ length: 201 }, (_, i) => ({ t: i, v: 1 })) })).toThrow()
  })
})
