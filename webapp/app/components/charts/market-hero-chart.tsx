"use client"

import { fixedDigits } from "@/app/lib/format"
import dynamic from "next/dynamic"
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { resolveAvailableRanges, resolveOpeningRange, resolveSeriesChange, resolveSeriesTone, distinctPointCount } from "./chart-data"
import { ChartRangeSelector } from "./chart-range-selector"
import { formatChartAxis, formatChartValue } from "./format"
import { HeroBalanceDisplay, type HeroBalanceVariant } from "./hero-balance-display"
import type { HeroScrubSample } from "./hero-scrub"
import { CHART_CONTROLS_ROW_CLASS, CHART_RANGE_OPTIONS, CHART_TAB_CLASS, type ChartFeed, type ChartPoint, type ChartRangeOption, type ChartValueFormat } from "./types"
import { ChartSkeleton } from "./chart-skeleton"
import { Skeleton } from "@/components/ui/skeleton"

/** Masked axis characters shown when the privacy toggle hides amounts. */
export const HERO_AXIS_MASK = "••"

const NO_POINTS: ChartPoint[] = []

/** The row of line tabs and ranges (30px) and its 12px gap: what the chart grows by when they sit over its foot. */
export const HERO_CONTROLS_OVER_CHART_HEIGHT = 42
/** The line's clearance over the chart's bottom edge under those controls: their row and a 20px buffer above it. */
export const HERO_CONTROLS_OVER_CHART_INSET = 50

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
  /** A legend mark before a tab's label, keyed by the label (Portfolio: each line's coloured dot, so tab and line link). */
  metricTabMarks?: Readonly<Record<string, ReactNode>>
  chartTone?: "positive" | "negative" | "neutral"
  balanceVariant?: HeroBalanceVariant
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
  /** With an aside: a title over the balance, at the top of the left column (Portfolio's greeting). */
  asideTitle?: ReactNode
  /**
   * From md, lay the line tabs and ranges over the chart's foot: the chart grows down by their row, the line stays clear
   * of them and its fill fades out under them. On a phone, where the row wraps, they stay under the chart.
   */
  controlsOverChart?: boolean
  /**
   * The history is still loading: the plot shows the detail pages' loading wave (ChartSkeleton) and the balance no
   * change, instead of a flat line at today's figure whose color then flips once the history lands (C43, Josue 7 Dec
   * 2026: one loading look).
   */
  loading?: boolean
  /**
   * How `loading` looks: the detail pages' drifting wave (the default), or calm skeleton bars where the plot and the
   * balance's change line will be (Portfolio, 21 Dec: no fake wave before the wallet's own chart).
   */
  loadingLook?: "wave" | "skeleton"
  /** The balance is not complete yet: it reads as a gray pill until it is. */
  valuePending?: boolean
  /**
   * Draws the plot in place of the single-line HeroAreaChart (Portfolio's combined chart), for the active range. It
   * reports hover with `onScrub` so the balance still follows it.
   */
  renderPlot?: (plot: {
    range: ChartRangeOption
    height: number | undefined
    footerInset: number
    onScrub: (sample: { value: number; label: string } | null) => void
  }) => ReactNode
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
  metricTabMarks,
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
  asideTitle,
  controlsOverChart = false,
  loading = false,
  loadingLook = "wave",
  valuePending = false,
  renderPlot,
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
  const { t } = useTranslation()

  const rangePoints = feed.rangeData[activeRange]
  // A line that is zero all along (a Spoke nothing was ever borrowed from) is the empty state, not a flat $0 line on a
  // made-up $0–$6 axis under "$0.00 ▲ $0.00" (B18).
  const allZero = !renderPlot && rangePoints.length > 0 && rangePoints.every((point) => point.value === 0)
  const points = emptyMessage || allZero ? NO_POINTS : rangePoints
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
  const formatDeltaPct = useCallback((v: number) => `${fixedDigits(Math.abs(v), 2)}%`, [])

  const valueText = formatValue(displayValue)

  const deltaAbs = scrub ? displayValue - firstValue : rangeChange.changeAbs
  const deltaPct = scrub ? scrubPct : rangeChange.pct
  // A rate's change is its points ("45.20% → 47.30%" reads +2.10%), never also a % of a % (R1#18, 23 Dec 2026).
  const pointsDelta = feed.valueFormat === "percent"
  const deltaText = pointsDelta
    ? `${fixedDigits(Math.abs(deltaAbs), 2)} pp`
    : deltaPct == null
    ? formatDeltaAbs(deltaAbs)
    : `${formatDeltaAbs(deltaAbs)} (${formatDeltaPct(deltaPct)})`

  // While scrubbing, always surface the sample timestamp (Uniswap header-as-tooltip).
  // At rest, respect `showMeta` for the feed's headline meta.
  const meta = scrub ? scrub.label || undefined : showMeta ? feed.headlineMeta : undefined

  const showFooter = showRangeSelector || Boolean(metricTabs?.length)
  const wide = useMediaQuery("(min-width: 768px)")
  const footerOverChart = controlsOverChart && showFooter && wide
  const chartHeight = footerOverChart && height ? height + HERO_CONTROLS_OVER_CHART_HEIGHT : height

  const balance = (
    <HeroBalanceDisplay
      value={hideValue ? "••••••••" : valueText}
      delta={loading || allZero ? undefined : deltaText}
      deltaPending={loading && loadingLook === "skeleton"}
      deltaTone={tone}
      meta={meta}
      hidden={hideValue}
      variant={balanceVariant}
      className={balanceClassName}
      valueSuffix={balanceSuffix}
      subtitle={balanceSubtitle}
      valuePending={valuePending}
      valueMorph
    />
  )
  const ranges = showRangeSelector ? (
    <ChartRangeSelector
      activeRange={activeRange}
      onRangeChange={setRequestedRange}
      ranges={availableRanges}
      compactOnPhone={Boolean(metricTabs?.length)}
    />
  ) : null
  const footer = showFooter ? (
    // C26 (Josue, 7 Dec 2026): every chart, phones and desktop, puts its line tabs on the left of the row and its ranges
    // on the right, so the two never trade sides between pages.
    <div
      className={cn(footerOverChart ? "absolute inset-x-0 bottom-0" : "mt-3", CHART_CONTROLS_ROW_CLASS)}
      data-hero-chart-footer={footerOverChart ? "over" : "under"}
    >
      {metricTabs?.length ? (
        <ChartMetricSelector
          tabs={metricTabs}
          activeTab={activeMetricTab ?? metricTabs[0]}
          onTabChange={onMetricTabChange}
          marks={metricTabMarks}
        />
      ) : (
        <span />
      )}
      {ranges}
    </div>
  ) : null
  const plot = (
    <>
      {/* A custom height is reserved here so the 210/240px loading placeholder doesn't make the
          page jump when the chart chunk arrives (detail heroes render at 310px). */}
      <div data-hero-chart-slot className="relative" style={chartHeight ? { minHeight: chartHeight } : undefined}>
      {loading ? (
        <div aria-hidden className="relative h-[210px] sm:h-[240px]" style={chartHeight ? { height: chartHeight } : undefined}>
          {loadingLook === "skeleton" ? (
            // The plot's own box, clear of the controls over its foot, so nothing moves when the chart lands.
            <Skeleton
              data-testid="hero-chart-pending"
              className="absolute inset-x-0 top-2 rounded-[10px]"
              style={{ bottom: footerOverChart ? HERO_CONTROLS_OVER_CHART_INSET : 0 }}
            />
          ) : (
            <ChartSkeleton />
          )}
        </div>
      ) : renderPlot ? (
        renderPlot({
          range: activeRange,
          height: chartHeight,
          footerInset: footerOverChart ? HERO_CONTROLS_OVER_CHART_INSET : 0,
          onScrub: (sample) =>
            setScrub(sample ? { x: 0, y: 0, time: 0, indexFloor: 0, progress: 0, ...sample } : null),
        })
      ) : (
      <HeroAreaChart
        data={points}
        activeRange={activeRange}
        height={chartHeight}
        gradientId={gradientId}
        tone={chartTone ?? (scrub ? tone : rangeTone)}
        formatValue={formatValue}
        formatYAxis={heroAxisFormatter(feed.valueFormat, hideValue)}
        valueCeiling={pointsDelta ? 100 : undefined}
        onScrubChange={setScrub}
        showAxes={showAxes}
        footerInset={footerOverChart ? HERO_CONTROLS_OVER_CHART_INSET : 0}
      />
      )}
      {!loading && !renderPlot && (emptyMessage || points.length < 2) ? (
        <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          {emptyMessage ?? (allZero ? t("No data available yet.") : "Not enough history for this range")}
        </p>
      ) : null}
      {footerOverChart ? footer : null}
      </div>
      {footerOverChart ? null : footer}
    </>
  )

  if (aside) {
    return (
      <div className="grid gap-6 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-10" data-hero-chart-split="">
        {/* The left column's title starts level with the rail's first title (Portfolio's Hot markets, 6px under the
            column's top); its aside follows the balance 20px below, not pushed down to the metric tabs (Josue, 22 Dec). */}
        <div className="flex min-w-0 flex-col gap-5 md:pt-1.5" data-hero-chart-aside="">
          <div>
            {asideTitle}
            {balance}
          </div>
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
  marks,
}: {
  tabs: readonly string[]
  activeTab: string
  onTabChange?: (tab: string) => void
  marks?: Readonly<Record<string, ReactNode>>
}) {
  // Marked tabs, and four or more (the Loop page's Deposited · Borrowed · Draw cap · Utilization), never wrap a label.
  const tight = Boolean(marks) || tabs.length >= 4
  return (
    <div
      className={cn(
        "inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5",
        // Where a language's labels outgrow a phone's row, the tabs scroll instead.
        tight && "min-w-0 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden",
      )}
    >
      {tabs.map((tab) => {
        const active = tab === activeTab
        const mark = marks?.[tab]
        return (
          <button
            key={tab}
            type="button"
            // Which line the chart draws, for screen readers too (R2#19).
            aria-pressed={active}
            onClick={() => onTabChange?.(tab)}
            className={cn(
              CHART_TAB_CLASS,
              // A marked tab keeps to its label's width with the mark, so four still fit beside the ranges (on a phone,
              // a notch smaller).
              tight && "shrink-0 gap-1 whitespace-nowrap px-1.5 max-sm:px-[5px] max-sm:text-[11px]",
              active ? "bg-muted text-foreground" : "text-foreground/75 hover:text-foreground",
            )}
          >
            {mark}
            {tab}
          </button>
        )
      })}
    </div>
  )
}
