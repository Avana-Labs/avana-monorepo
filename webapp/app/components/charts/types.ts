export const CHART_RANGE_OPTIONS = ["1D", "1W", "1M", "3M", "1Y", "All"] as const

/**
 * A hero chart's series tab (Net value, Supplied, Borrowed), shared by the chart and its loading skeleton so both
 * draw the same box: 12px on a phone (10px was too small to read), with a 44px touch area (globals.css).
 */
export const CHART_TAB_CLASS =
  "tap-area-y relative flex h-6 min-w-[52px] items-center justify-center rounded-full px-2 text-[12px] font-semibold transition-[color] sm:text-[10.5px]"

/**
 * C19: the row under a hero chart, the ranges at one side and the series tabs at the other. It never wraps: where the row
 * itself is too narrow for both (not only on a phone: beside the Portfolio's summary from 1279px down), the ranges
 * collapse into one pill (ChartRangeSelector's compactOnPhone).
 */
export const CHART_CONTROLS_ROW_CLASS = "[container-type:inline-size] flex items-center justify-between gap-2 sm:gap-3"

export type ChartRangeOption = (typeof CHART_RANGE_OPTIONS)[number]

export type ChartPoint = {
  time: number
  value: number
  label: string
}

export type ChartRangeData = Record<ChartRangeOption, ChartPoint[]>

/** How raw chart values are rendered in the headline, tooltip, and Y-axis. */
export type ChartValueFormat = "usd" | "usdCompact" | "price" | "percent" | "ratio"

/**
 * A complete, render-ready payload for any hero chart (portfolio, pool, asset).
 * This is the single contract the data layer (`app/lib/chart-feeds`) produces
 * and the universal chart UI consumes. Keep it free of functions so it can be
 * returned verbatim from an API.
 */
export type ChartFeed = {
  /** Pre-formatted headline value, e.g. "$883.74" or "$312.4M". */
  headlineValue: string
  /** Pre-formatted delta, e.g. "$6.89 (0.78%) today" or "2.10%". */
  headlineDelta: string
  deltaTone: "positive" | "negative"
  /** Optional muted meta shown after the delta (e.g. a date). */
  headlineMeta?: string
  /** Chart samples keyed by range. */
  rangeData: ChartRangeData
  /** Controls value formatting in headline-on-hover, tooltip, and Y-axis. */
  valueFormat: ChartValueFormat
}
