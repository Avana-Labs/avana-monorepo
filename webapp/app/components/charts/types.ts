export const CHART_RANGE_OPTIONS = ["1D", "1W", "1M", "3M", "1Y", "All"] as const

export const CHART_TAB_CLASS =
  "tap-area-y relative flex h-6 min-w-[52px] items-center justify-center rounded-full px-2 text-[12px] font-semibold transition-[color] sm:text-[10.5px]"

/** It never wraps: where the row itself is too narrow for both (not only on a phone: beside the Portfolio's summary from 1279px down), the ranges collapse into one pill (ChartRangeSelector's compactOnPhone). */
export const CHART_CONTROLS_ROW_CLASS = "[container-type:inline-size] flex items-center justify-between gap-2 sm:gap-3"

export type ChartRangeOption = (typeof CHART_RANGE_OPTIONS)[number]

export type ChartPoint = {
  time: number
  value: number
  label: string
}

export type ChartRangeData = Record<ChartRangeOption, ChartPoint[]>

export type ChartValueFormat = "usd" | "usdCompact" | "price" | "percent" | "ratio"

/**
 * A complete, render-ready payload for any hero chart (portfolio, pool, asset).
 * This is the single contract the data layer (`app/lib/chart-feeds`) produces
 * and the universal chart UI consumes. Keep it free of functions so it can be
 * returned verbatim from an API.
 */
export type ChartFeed = {
  headlineValue: string
  headlineDelta: string
  deltaTone: "positive" | "negative"
  headlineMeta?: string
  rangeData: ChartRangeData
  valueFormat: ChartValueFormat
}
