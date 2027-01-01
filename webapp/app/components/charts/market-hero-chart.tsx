"use client"

import { fixedDigits } from "@/app/lib/format"
import dynamic from "next/dynamic"
import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { resolveAvailableRanges, resolveOpeningRange, resolveSeriesChange, resolveSeriesTone, distinctPointCount } from "./chart-data"
import { ChartRangeSelector } from "./chart-range-selector"
import { formatChartAxis, formatChartValue } from "./format"
import { HeroBalanceDisplay, type HeroBalanceVariant } from "./hero-balance-display"
import type { HeroScrubSample } from "./hero-scrub"
import { CHART_CONTROLS_ROW_CLASS, CHART_RANGE_OPTIONS, CHART_TAB_CLASS, type ChartFeed, type ChartPoint, type ChartRangeOption, type ChartValueFormat } from "./types"
import { ChartSkeleton } from "./chart-skeleton"
import { CHART_DOT_GRID_CLASS } from "./dot-grid"
import { Skeleton } from "@/components/ui/skeleton"

/** Masked axis characters shown when the privacy toggle hides amounts. */
export const HERO_AXIS_MASK = "••"

const NO_POINTS: ChartPoint[] = []

/**
 * Y-axis label formatter. When the privacy toggle hides amounts (`hideValue`), the
 * axis is masked too — otherwise the chart still leaks the portfolio magnitude via
 * its "$40.7K" gridline labels while the headline reads "••••".
 */
export function heroAxisFormatter(
  valueFormat: ChartValueFormat,
  hideValue: boolean,
): (value: number, ticks?: readonly number[]) => string {
  if (hideValue) return () => HERO_AXIS_MASK
  return (value: number, ticks?: readonly number[]) => formatChartAxis(valueFormat, value, ticks)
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
   * them (the default); off, the ranges, the metric tabs and the hover readout stay.
   */
  showAxes?: boolean
  /**
   * A panel for a left column (Portfolio's hero): the balance and this panel sit on the left,
   * the chart on the right in a card with its line tabs and ranges, stacked on a phone. The balance keeps following the hover.
   */
  aside?: ReactNode
  /** With an aside: the balance's own name over it ("Net value"). */
  asideLabel?: ReactNode
  /**
   * The history is still loading: the plot shows the detail pages' loading wave (ChartSkeleton) and the balance no
   * change, instead of a flat line at today's figure whose color then flips once the history lands (one loading look).
   */
  loading?: boolean
  /**
   * How `loading` looks: the detail pages' drifting wave (the default), or calm skeleton bars where the plot and the
   * balance's change line will be (Portfolio: no fake wave before the wallet's own chart).
   */
  loadingLook?: "wave" | "skeleton"
  /** The balance is not complete yet: it reads as a gray pill until it is. */
  valuePending?: boolean
  /**
   * Draws the plot in place of the single-line HeroAreaChart (Portfolio's combined chart), for the active range. It
   * reports hover with `onScrub` so the balance still follows it, and places the ranges (`controls`) under itself.
   */
  renderPlot?: (plot: {
    range: ChartRangeOption
    height: number | undefined
    controls: ReactNode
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
  asideLabel,
  loading = false,
  loadingLook = "wave",
  valuePending = false,
  renderPlot,
}: MarketHeroChartProps) {
  // Only offer ranges the feed can actually populate. Daily-granularity feeds omit
  // 1H/1D (which would render as duplicate sparse 2-point lines). Live heroes also opt
  // out of the synthetic 1D via `hideIntradayRange` so the headline can't jump to it.
  const availableRanges = useMemo(() => {
    const hasLine = (range: ChartRangeOption) => distinctPointCount(feed.rangeData[range] ?? []) >= 2
    // Every range, but never a 1D with no day of points to draw while a longer range has a line.
    const resolved = showEmptyRanges
      ? CHART_RANGE_OPTIONS.filter((range) => range !== "1D" || hasLine("1D") || !CHART_RANGE_OPTIONS.some(hasLine))
      : resolveAvailableRanges(feed.rangeData)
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
  // made-up $0–$6 axis under "$0.00 ▲ $0.00".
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
  // A rate's change is its points ("45.20% → 47.30%" reads +2.10%), never also a % of a %.
  const pointsDelta = feed.valueFormat === "percent"
  const deltaText = pointsDelta
    ? `${fixedDigits(Math.abs(deltaAbs), 2)} pp`
    : deltaPct == null
    ? formatDeltaAbs(deltaAbs)
    : `${formatDeltaAbs(deltaAbs)} (${formatDeltaPct(deltaPct)})`

  // While scrubbing, always surface the sample timestamp (Uniswap header-as-tooltip).
  // At rest, respect `showMeta` for the feed's headline meta.
  const meta = scrub ? scrub.label || undefined : showMeta ? feed.headlineMeta : undefined

  const showFooter = !aside && (showRangeSelector || Boolean(metricTabs?.length))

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
      mutedCents={Boolean(aside)}
    />
  )
  const ranges = showRangeSelector ? (
    <ChartRangeSelector
      activeRange={activeRange}
      onRangeChange={setRequestedRange}
      ranges={availableRanges}
      // A drawn plot (Portfolio) carries its ranges beside its legend: the dropdown on a phone, as the line tabs do.
      compactOnPhone={Boolean(metricTabs?.length) || Boolean(renderPlot)}
    />
  ) : null
  const footer = showFooter ? (
    // Every chart, phones and desktop, puts its line tabs on the left of the row and its ranges
    // on the right, so the two never trade sides between pages.
    <div
      className={cn("mt-3", CHART_CONTROLS_ROW_CLASS)}
      data-hero-chart-footer=""
    >
      {metricTabs?.length ? (
        <ChartMetricSelector
          tabs={metricTabs}
          activeTab={activeMetricTab ?? metricTabs[0]}
          onTabChange={onMetricTabChange}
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
      <div
        data-hero-chart-slot
        // A drawn plot grows with its card, so the card never holds empty room under it.
        className={cn("relative", renderPlot && "flex flex-1 flex-col")}
        style={height ? { minHeight: height } : undefined}
      >
      {loading && renderPlot && loadingLook === "skeleton" ? (
        // The drawn plot's own parts: its dot grid, then the legend's row with the ranges, so nothing changes shape when
        // the lines land.
        <div data-testid="hero-chart-pending" className="flex flex-1 flex-col lg:justify-end">
          <div
            aria-hidden
            className={cn("relative flex-1 animate-pulse [animation-duration:2.4s] lg:h-[var(--plot-min-h)] lg:flex-none", CHART_DOT_GRID_CLASS)}
            style={height ? ({ "--plot-min-h": `${height}px` } as CSSProperties) : undefined}
          />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 [container-type:inline-size]">
            <div aria-hidden className="flex items-center gap-x-4">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-3 w-16 rounded-xs" />
              ))}
            </div>
            {ranges}
          </div>
        </div>
      ) : loading ? (
        <div aria-hidden className="relative h-[210px] sm:h-[240px]" style={height ? { height } : undefined}>
          {loadingLook === "skeleton" ? (
            // The plot's own box, so nothing moves when the chart lands.
            <Skeleton data-testid="hero-chart-pending" className="absolute inset-x-0 bottom-0 top-2 rounded-[10px]" />
          ) : (
            <ChartSkeleton />
          )}
        </div>
      ) : renderPlot ? (
        renderPlot({
          range: activeRange,
          height,
          controls: ranges,
          onScrub: (sample) =>
            setScrub(sample ? { x: 0, y: 0, time: 0, indexFloor: 0, progress: 0, ...sample } : null),
        })
      ) : (
      <HeroAreaChart
        data={points}
        activeRange={activeRange}
        height={height}
        gradientId={gradientId}
        tone={chartTone ?? (scrub ? tone : rangeTone)}
        formatValue={formatValue}
        formatYAxis={heroAxisFormatter(feed.valueFormat, hideValue)}
        valueCeiling={pointsDelta ? 100 : undefined}
        onScrubChange={setScrub}
        showAxes={showAxes}
      />
      )}
      {!loading && !renderPlot && (emptyMessage || points.length < 2) ? (
        <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          {emptyMessage ?? (allZero ? t("No data available yet.") : "Not enough history for this range")}
        </p>
      ) : null}
      </div>
      {footer}
    </>
  )

  if (aside) {
    const controls = (
      <div className={CHART_CONTROLS_ROW_CLASS} data-hero-chart-controls="">
        {metricTabs?.length ? (
          <ChartMetricSelector tabs={metricTabs} activeTab={activeMetricTab ?? metricTabs[0]} onTabChange={onMetricTabChange} />
        ) : (
          <span />
        )}
        {ranges}
      </div>
    )
    return (
      // A phone reads the balance, the chart, then the panel; from lg the balance and the panel run down the
      // chart's left, as tall as its card. The card holds the line's tabs and ranges on its top row.
      <div
        className={cn(
          "grid gap-y-6 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-8 xl:grid-cols-[minmax(0,17.5rem)_minmax(0,1fr)] xl:gap-x-10",
          renderPlot ? "max-lg:gap-y-3" : "max-lg:gap-y-5",
        )}
        data-hero-chart-split=""
      >
        <div className="min-w-0 lg:pt-4">
          {asideLabel ? <div className="mb-1.5 text-[15px] leading-5 text-muted-foreground">{asideLabel}</div> : null}
          {balance}
        </div>
        <div
          className={cn(
            "min-w-0 rounded-radius-card px-3 pb-3 sm:px-4 lg:col-start-2 lg:row-span-2 lg:row-start-1",
            renderPlot && "flex flex-col",
            // A drawn plot carries the ranges under itself, on a lighter card that fades in from its left and top and
            // a little toward its bottom and right (no hard edge or corner); the line chart keeps them on top. On a phone
            // the card's faded top shows nothing, so the plot starts at its edge, right under the balance.
            renderPlot
              ? "relative pt-3 max-lg:pb-1 max-lg:pt-0 lg:pb-2 before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:bg-card/60 before:content-[''] before:[mask-image:linear-gradient(to_bottom,transparent,black_30%,black_75%,rgba(0,0,0,0.3)),linear-gradient(to_right,transparent,black_15%,black_85%,rgba(0,0,0,0.45))] before:[mask-composite:intersect] before:[-webkit-mask-composite:source-in]"
              : "bg-card pt-3.5",
          )}
          data-hero-chart-card=""
        >
          {renderPlot ? plot : (
            <>
              {controls}
              <div className="mt-3">{plot}</div>
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-col lg:col-start-1 lg:row-start-2 lg:pb-3" data-hero-chart-aside="">
          {aside}
        </div>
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
  // Four or more (the Loop page's Deposited · Borrowed · Draw cap · Utilization) never wrap a label.
  const tight = tabs.length >= 4
  return (
    <div
      className={cn(
        "inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5",
        // Where a language's labels outgrow a phone's row, the tabs scroll sideways instead; never up and down (the
        // buttons' touch areas are taller than the pill, and overflow-x alone made it scroll vertically).
        tight && "min-w-0 max-sm:overflow-x-auto max-sm:overflow-y-hidden max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden",
      )}
    >
      {tabs.map((tab) => {
        const active = tab === activeTab
        return (
          <button
            key={tab}
            type="button"
            // Which line the chart draws, for screen readers too.
            aria-pressed={active}
            onClick={() => onTabChange?.(tab)}
            className={cn(
              CHART_TAB_CLASS,
              // Each keeps to its label's width, so four still fit beside the ranges (on a phone, a notch smaller).
              tight && "shrink-0 gap-1 whitespace-nowrap px-1.5 max-sm:px-[5px] max-sm:text-[11px]",
              active ? "bg-muted text-foreground" : "text-foreground/75 hover:text-foreground",
            )}
          >
            {tab}
          </button>
        )
      })}
    </div>
  )
}
