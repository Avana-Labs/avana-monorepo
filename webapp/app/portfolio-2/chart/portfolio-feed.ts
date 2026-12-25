import { formatChartPointLabel } from "@/app/components/charts/format"
import {
  CHART_RANGE_OPTIONS,
  type ChartFeed,
  type ChartPoint,
  type ChartRangeData,
  type ChartValueFormat,
} from "@/app/components/charts/types"
import { chartStart, fundedPoints, rangeLine } from "./combo-chart-model"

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
    headlineValue: "",
    headlineDelta: "",
    deltaTone: "positive",
    ...(meta ? { headlineMeta: meta } : {}),
    rangeData,
    valueFormat,
  }
}
