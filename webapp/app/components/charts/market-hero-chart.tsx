"use client"

import dynamic from "next/dynamic"
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { resolveAvailableRanges, resolveOpeningRange, resolveSeriesChange, resolveSeriesTone, distinctPointCount } from "./chart-data"
import { ChartRangeSelector } from "./chart-range-selector"
import { formatChartAxis, formatChartValue } from "./format"
import { HeroBalanceDisplay } from "./hero-balance-display"
import type { HeroScrubSample } from "./hero-scrub"
import { CHART_RANGE_OPTIONS, type ChartFeed, type ChartPoint, type ChartRangeOption, type ChartValueFormat } from "./types"
import { ChartSkeleton } from "./chart-skeleton"

/** Masked axis characters shown when the privacy toggle hides amounts. */
export const HERO_AXIS_MASK = "••"

const NO_POINTS: ChartPoint[] = []

/**
 * Y-axis label formatter. When the privacy toggle hides amounts (`hideValue`), the
 * axis is masked too — otherwise the chart still leaks the portfolio magnitude via
 * its "$40.7K" gridline labels while the headline reads "••••".
 */
export function heroAxisFormatter(valueFormat: ChartValueFormat, hideValue: boolean): (value: number) => string {
  if (hideValue) return () => HERO_AXIS_MASK
  return (value: number) => formatChartAxis(valueFormat, value)
}

const HeroAreaChart = dynamic(() => import("./hero-area-chart").then((mod) => mod.HeroAreaChart), {
  ssr: false,
  loading: () => <HeroAreaChartPlaceholder />,
})

function HeroAreaChartPlaceholder() {
  return (
    <div aria-hidden className="relative h-[210px] sm:h-[240px]">
      <ChartSkeleton />
    </div>
  )
}

type MarketHeroChartProps = {
  feed: ChartFeed
  defaultRange?: ChartRangeOption
  /** Hide the headline value (used for privacy toggles on the portfolio). */
  hideValue?: boolean
  height?: number
  gradientId?: string
  /** Small uppercase label naming the metric (e.g. "Total borrows"). */
  label?: string
  showMeta?: boolean
  metricTabs?: readonly string[]
  activeMetricTab?: string
  onMetricTabChange?: (tab: string) => void
  chartTone?: "positive" | "negative" | "neutral"
  balanceVariant?: "default" | "strong" | "quiet" | "hero"
  balanceClassName?: string
  /** Inline node next to the headline value (e.g. an info tooltip). */
  balanceSuffix?: ReactNode
  /** Node under the headline delta (e.g. an "Assets · Debt" breakdown). */
  balanceSubtitle?: ReactNode
  /** When false, lock to `defaultRange` and hide the 1D/1W/… pills. */
  showRangeSelector?: boolean
  /** Keep the range controls visible while the market is collecting history. */
  showEmptyRanges?: boolean
  /**
   * Drop the intraday "1D" range from the selector. Daily-granularity (live/Convex-backed)
   * feeds synthesize 1D as a seeded random walk, so offering it lets the headline jump to
   * values that never happened. Longer ranges still slice real history.
   */
  hideIntradayRange?: boolean
  /**
   * Shown over an empty chart in place of the series (e.g. "No position in this market"), so a feed with nothing to
   * draw reads as empty instead of as a flat $0 line.
   */
  emptyMessage?: string
  /**
   * The chart's value axis, its dates and the value pill on the axis (HeroAreaChart `showAxes`). The detail pages keep
   * them (the default); Portfolio 2 turns them off and keeps the ranges, the metric tabs and the hover readout (P24).
   */
  showAxes?: boolean
  /**
   * A panel for a left column (UX13, Portfolio's hero as Aave Pro's home): the balance and this panel sit on the left,
   * the chart with its ranges and tabs on the right, stacked on a phone. The balance keeps following the hover.
   */
  aside?: ReactNode
}

/**
 * The universal hero chart used across portfolio, pool, and asset pages.
 * Give it a `ChartFeed` (from `app/lib/chart-feeds`) and it renders the
 * balance, the area chart, and the range selector — with hover-to-inspect.
 */
export function MarketHeroChart({
  feed,
  defaultRange = "1D",
  hideValue = false,
  height,
  gradientId = "marketHeroFill",
  label,
  showMeta = true,
  metricTabs,
  activeMetricTab,
  onMetricTabChange,
  chartTone,
  balanceVariant = "default",
  balanceClassName,
  balanceSuffix,
  balanceSubtitle,
  showRangeSelector = true,
  showEmptyRanges = false,
  hideIntradayRange = false,
  emptyMessage,
  showAxes = true,
  aside,
}: MarketHeroChartProps) {
  // Only offer ranges the feed can actually populate. Daily-granularity feeds omit
  // 1H/1D (which would render as duplicate sparse 2-point lines). Live heroes also opt
  // out of the synthetic 1D via `hideIntradayRange` so the headline can't jump to it.
  const availableRanges = useMemo(() => {
    const resolved = showEmptyRanges ? [...CHART_RANGE_OPTIONS] : resolveAvailableRanges(feed.rangeData)
    if (!hideIntradayRange) return resolved
    const withoutIntraday = resolved.filter((range) => range !== "1D")
    // Keep 1D when it is the only range with a real line (a market with about a day of history), so the chart
    // shows that day instead of "Not enough history".
    const longerHasLine = withoutIntraday.some((range) => distinctPointCount(feed.rangeData[range] ?? []) >= 2)
    return withoutIntraday.length > 0 && longerHasLine ? withoutIntraday : resolved
  }, [feed.rangeData, hideIntradayRange, showEmptyRanges])
  // Until the viewer picks a range, open on `defaultRange`, or on 1D/1W when the default would be mostly empty.
  const [requestedRange, setRequestedRange] = useState<ChartRangeOption | null>(null)
  const openingRange = useMemo(
    () => resolveOpeningRange(feed.rangeData, availableRanges, defaultRange),
    [availableRanges, defaultRange, feed.rangeData],
  )
  const wantedRange = requestedRange ?? openingRange
  const activeRange = showRangeSelector
    ? availableRanges.includes(wantedRange)
      ? wantedRange
      : availableRanges[0]
    : defaultRange
  const [scrub, setScrub] = useState<HeroScrubSample | null>(null)
  // Subscribe so headline / delta / axis re-render when the active currency changes.
  useCurrency()

  const points = emptyMessage ? NO_POINTS : feed.rangeData[activeRange]
  const tipValue = points[points.length - 1]?.value ?? feed.rangeData.All.at(-1)?.value ?? 0

  // The chart color and the headline delta both follow the active range's
  // real trend (first → last), so a dip shows red everywhere.
  const rangeTone = resolveSeriesTone(points)
  const rangeChange = useMemo(() => resolveSeriesChange(points), [points])

  const displayValue = scrub?.value ?? tipValue
  const firstValue = points[0]?.value ?? displayValue
  const scrubPct = firstValue ? ((displayValue - firstValue) / firstValue) * 100 : null
  const tone = scrub ? (displayValue >= firstValue ? ("positive" as const) : ("negative" as const)) : rangeTone

  const formatValue = useCallback((v: number) => formatChartValue(feed.valueFormat, v), [feed.valueFormat])
  const formatDeltaAbs = useCallback((v: number) => formatChartValue(feed.valueFormat, Math.abs(v)), [feed.valueFormat])
  const formatDeltaPct = useCallback((v: number) => `${Math.abs(v).toFixed(2)}%`, [])

  const valueText = formatValue(displayValue)

  const deltaAbs = scrub ? displayValue - firstValue : rangeChange.changeAbs
  const deltaPct = scrub ? scrubPct : rangeChange.pct
  const deltaText = deltaPct == null
    ? formatDeltaAbs(deltaAbs)
    : `${formatDeltaAbs(deltaAbs)} (${formatDeltaPct(deltaPct)})`

  // While scrubbing, always surface the sample timestamp (Uniswap header-as-tooltip).
  // At rest, respect `showMeta` for the feed's headline meta.
  const meta = scrub ? scrub.label || undefined : showMeta ? feed.headlineMeta : undefined

  const showFooter = showRangeSelector || Boolean(metricTabs?.length)

  const balance = (
    <HeroBalanceDisplay
      value={hideValue ? "••••••••" : valueText}
      delta={deltaText}
      deltaTone={tone}
      meta={meta}
      hidden={hideValue}
      variant={balanceVariant}
      className={balanceClassName}
      valueSuffix={balanceSuffix}
      subtitle={balanceSubtitle}
      valueMorph
    />
  )
  const ranges = showRangeSelector ? (
    <ChartRangeSelector activeRange={activeRange} onRangeChange={setRequestedRange} ranges={availableRanges} />
  ) : null
  const plot = (
    <>
      {/* UX24 (Josue, 5 Dec): beside an aside the ranges sit over the chart's top-right corner; on a phone, where the
          aside stacks over the chart, they stay in the row under it (UX32). */}
      {aside && ranges ? (
        <div className="mb-3 hidden justify-end md:flex" data-hero-chart-ranges="top">
          {ranges}
        </div>
      ) : null}
      {/* A custom height is reserved here so the 210/240px loading placeholder doesn't make the
          page jump when the chart chunk arrives (detail heroes render at 310px). */}
      <div data-hero-chart-slot className="relative" style={height ? { minHeight: height } : undefined}>
      <HeroAreaChart
        data={points}
        activeRange={activeRange}
        height={height}
        gradientId={gradientId}
        tone={chartTone ?? (scrub ? tone : rangeTone)}
        formatValue={formatValue}
        formatYAxis={heroAxisFormatter(feed.valueFormat, hideValue)}
        onScrubChange={setScrub}
        showAxes={showAxes}
      />
      {emptyMessage || points.length < 2 ? (
        <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          {emptyMessage ?? "Not enough history for this range"}
        </p>
      ) : null}
      </div>
      {showFooter ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {aside ? <span className="md:hidden">{ranges}</span> : (ranges ?? <span />)}
          {metricTabs?.length ? (
            <ChartMetricSelector
              tabs={metricTabs}
              activeTab={activeMetricTab ?? metricTabs[0]}
              onTabChange={onMetricTabChange}
            />
          ) : null}
        </div>
      ) : null}
    </>
  )

  if (aside) {
    return (
      <div className="grid gap-6 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-10" data-hero-chart-split="">
        <div className="min-w-0">
          {balance}
          {aside}
        </div>
        <div className="relative min-w-0">{plot}</div>
      </div>
    )
  }

  return (
    <div className="relative space-y-2">
      {/* Metric name kept for screen readers / internal recognition; hidden visually. */}
      {label ? (
        <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
      ) : null}
      {balance}
      {plot}
    </div>
  )
}

function ChartMetricSelector({
  tabs,
  activeTab,
  onTabChange,
}: {
  tabs: readonly string[]
  activeTab: string
  onTabChange?: (tab: string) => void
}) {
  return (
    <div className="inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5">
      {tabs.map((tab) => {
        const active = tab === activeTab
        return (
          <button
            key={tab}
            type="button"
            onClick={() => onTabChange?.(tab)}
            className={[
              "flex h-6 min-w-[52px] items-center justify-center rounded-full px-2 text-[10px] font-semibold transition-[color] sm:text-[10.5px]",
              active ? "bg-muted text-foreground" : "text-foreground/75 hover:text-foreground",
            ].join(" ")}
          >
            {tab}
          </button>
        )
      })}
    </div>
  )
}
