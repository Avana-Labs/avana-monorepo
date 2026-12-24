"use client"

import { useId } from "react"
import { HERO_CHART_FILL_OPACITY, HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import { sparklinePath } from "./hot-markets-model"

/** The trend: a small copy of the detail pages' chart, its line over the soft fill (HeroAreaChart's look). */
export const TREND_WIDTH = 64
const TREND_HEIGHT = 28

/**
 * The row's APY trend: the detail pages' chart in small (its line, in the trend's tone, over the soft fill fading
 * downward), with no axes and nothing to point at. The account panel's wallet card draws its net value with it (UX30),
 * at its own size, and the token pickers a token's day of prices.
 */
export function HotMarketTrend({
  series,
  up,
  width = TREND_WIDTH,
  height = TREND_HEIGHT,
}: {
  series: readonly number[] | undefined
  up: boolean
  width?: number
  height?: number
}) {
  const gradientId = `hot-trend-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  const line = sparklinePath(series, width, height)
  if (!line) return <span className="shrink-0" style={{ width }} aria-hidden />
  const tone = HERO_CHART_TONES[up ? "positive" : "negative"]
  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block shrink-0 overflow-visible"
      data-hot-market-trend=""
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.fill} stopOpacity={HERO_CHART_FILL_OPACITY.top} />
          <stop offset="100%" stopColor={tone.fill} stopOpacity={HERO_CHART_FILL_OPACITY.bottom} />
        </linearGradient>
      </defs>
      <path d={`${line}L${width},${height}L0,${height}Z`} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke={tone.stroke} strokeWidth="1" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
