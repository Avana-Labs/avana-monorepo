import { formatChartPointLabel } from "@/app/components/charts/format"
import {
  CHART_RANGE_OPTIONS,
  type ChartFeed,
  type ChartPoint,
  type ChartRangeData,
  type ChartValueFormat,
} from "@/app/components/charts/types"
import { chartStart, fundedPoints, rangeLine } from "./combo-chart-model"

/**
 * One Portfolio line as the detail pages' hero chart (`MarketHeroChart`) takes it: every range's points, ending on
 * today's live figure. A line with nothing recorded yet runs flat at that figure across the range (`rangeLine`), so
 * the chart always draws. The headline value and its change come from the points, as on the detail pages; `meta`
 * follows the change (Portfolio: the Net APY).
 */
export function portfolioChartFeed({
  history,
  today,
  valueFormat,
  nowMs,
  meta,
}: {
  history: readonly ChartPoint[]
  today: number | null
  valueFormat: ChartValueFormat
  nowMs: number
  meta?: string
}): ChartFeed {
  const rangeData = {} as ChartRangeData
  const points = fundedPoints(history, today)
  for (const range of CHART_RANGE_OPTIONS) {
    const label = (time: number) => formatChartPointLabel(new Date(time).toISOString(), range)
    rangeData[range] = rangeLine(points, today, chartStart(range, nowMs, points), nowMs, label)
  }
  return {
    // The chart works its headline out from the points; these are its resting fallbacks.
    headlineValue: "",
    headlineDelta: "",
    deltaTone: "positive",
    ...(meta ? { headlineMeta: meta } : {}),
    rangeData,
    valueFormat,
  }
}
