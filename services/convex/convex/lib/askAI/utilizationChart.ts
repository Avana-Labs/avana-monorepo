// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v, type Infer } from "convex/values"
import { PRICE_CHART_MAX_POINTS, type PriceChartWidget } from "./priceChart"

/**
 * An Earn market's utilization line, as the asker's tab reads it from the market's Earn page (`/api/ask-utilization`):
 * the same points that page's Utilization chart draws, on the network the question is asked from.
 */
export const pageChartValidator = v.object({
  metric: v.literal("utilization"),
  symbol: v.string(),
  range: v.union(v.literal("1D"), v.literal("7D"), v.literal("30D"), v.literal("90D"), v.literal("1Y")),
  points: v.array(v.object({ t: v.number(), v: v.number() })),
})
export type PageChart = Infer<typeof pageChartValidator>

export function assertPageChartBounds(chart: PageChart): void {
  if (!/^[A-Za-z0-9.]{1,16}$/.test(chart.symbol)) throw new Error("Chart symbol is invalid")
  if (chart.points.length < 2 || chart.points.length > PRICE_CHART_MAX_POINTS) throw new Error("Chart points are out of bounds")
  if (!chart.points.every((point) => Number.isFinite(point.t) && Number.isFinite(point.v) && point.v >= 0 && point.v <= 100))
    throw new Error("Chart points are invalid")
}

export function utilizationChartWidget(chart: PageChart, asOf: number): PriceChartWidget {
  return {
    type: "price_chart",
    range: chart.range,
    currency: "usd",
    metric: "utilization",
    series: [
      {
        symbol: chart.symbol,
        name: chart.symbol,
        coingeckoId: "",
        tradingViewSymbol: null,
        points: [...chart.points].sort((a, b) => a.t - b.t),
        source: "Avana",
      },
    ],
    asOf,
  }
}

const pct = (value: number) => Math.round(value * 100) / 100

/** What the model is told of the line: its latest, its change in percentage points, and its low and high. */
export function utilizationChartSummary(widget: PriceChartWidget) {
  const series = widget.series[0]!
  const values = series.points.map((point) => point.v)
  const first = values[0]!
  const last = values.at(-1)!
  return {
    metric: "utilization",
    symbol: series.symbol,
    range: widget.range,
    latestPct: pct(last),
    changePp: pct(last - first),
    lowPct: pct(Math.min(...values)),
    highPct: pct(Math.max(...values)),
  }
}
