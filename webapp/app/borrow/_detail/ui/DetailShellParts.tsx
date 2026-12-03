"use client"

import type { ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { NetworkBadge, useNetworkBadgeLabel } from "@/app/components/network-badge"
import { ChartRangeSelector } from "@/app/components/charts/chart-range-selector"
import type { ChartRangeOption } from "@/app/components/charts/types"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The detail pages' loading-shell copies of the parts that live outside the detail sections: the contract line
 * (HeroContractLine), the hero chart (MarketHeroChart), the stats grid (FlatStatsGrid) and the About block
 * (AboutNewsSection). Each has the same elements and classes as the part it copies, with grey bars where the values
 * go, so the page replaces the shell without moving. `__tests__/detail-shell-parity.test.tsx` renders each copy beside
 * its part and compares their classes: a change to the part fails there until the copy follows.
 */

function noop() {}

/**
 * A grey bar in a line of text. On a `leading-none` line it sits at the top (`flush`), so the line keeps its height;
 * on a taller line it is centred.
 */
function TextBar({ className, flush = false }: { className?: string; flush?: boolean }) {
  return <Skeleton className={cn("inline-block rounded-xs", flush ? "align-top" : "align-middle", className)} />
}

/** HeroContractLine's dot between facts. */
function MetaDot() {
  return (
    <span aria-hidden className="text-foreground/35">
      ·
    </span>
  )
}

function MetaFact() {
  return (
    <span className="inline-flex items-center gap-2">
      <MetaDot />
      <Skeleton className="h-[15px] w-20 rounded-xs" />
    </span>
  )
}

/**
 * HeroContractLine: the network pill (the selected mode is known before the data) or the chain, the venue and the
 * facts, then the contract's address slot. The slot is 32px tall (min-h-8), more than the 15px text, so it sets the
 * line's height: the panel and the chart under the identity row start where the page's do.
 *
 * `facts`: Loop and Borrow pool lines list facts after the pill ("· Uniswap v4 · 0.30% · 0x…"); Lend and Borrow asset
 * lines start with the venue and divide it from the address with a rule.
 */
export function HeroContractLinePlaceholder({ facts }: { facts: boolean }) {
  const badgeLabel = useNetworkBadgeLabel()
  return (
    <div
      className={`mt-0 flex flex-wrap items-center gap-y-1 text-[15px] font-medium text-foreground/75 ${facts ? "gap-x-2" : "gap-x-3"}`}
      data-testid="detail-contract-line-skeleton"
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        {facts ? null : <Skeleton className="h-[15px] w-24 rounded-xs" />}
        {badgeLabel ? <NetworkBadge label={badgeLabel} /> : <Skeleton className="h-[15px] w-16 rounded-xs" />}
      </span>
      {facts ? (
        <>
          <MetaFact />
          <MetaFact />
          <MetaDot />
        </>
      ) : (
        <span aria-hidden className="hidden h-5 w-px bg-border sm:block" />
      )}
      <span className="inline-flex min-h-8 items-center gap-1.5">
        <Skeleton className="h-[15px] w-28 rounded-xs" />
      </span>
    </div>
  )
}

/**
 * The hero figure's text box (HeroBalanceDisplay, "strong"): a known figure is drawn in it, otherwise a bar. The
 * figure's own `leading-none` is dropped there by the class merge (its font size wins), so the line keeps the page's
 * 1.5 line height; the copy does the same.
 */
export const HERO_FIGURE_CLASS =
  "text-foreground text-[29px] font-normal tracking-[-0.015em] sm:text-[32px] md:text-[34px]"

/** Every detail hero draws its chart 310px tall (MarketHeroChart height={310}). */
const CHART_HEIGHT = 310

/** HeroAreaChart's plot inset: its gridlines run from 58px below the top to 34px above the bottom. */
export const CHART_PLOT_TOP = 58
export const CHART_PLOT_BOTTOM = 34

/** The gridlines' heights: six on a chart 640px wide or more, five below (HeroAreaChart). */
export function chartGridlineYs(count: number): number[] {
  const plot = CHART_HEIGHT - CHART_PLOT_TOP - CHART_PLOT_BOTTOM
  return Array.from({ length: count }, (_, index) => CHART_PLOT_TOP + (plot * index) / (count - 1))
}

const WIDE_GRIDLINES = chartGridlineYs(6)
const NARROW_GRIDLINES = chartGridlineYs(5)

/** HeroAreaChart's frame at 310px: its dotted backdrop. */
const CHART_FRAME_CLASS =
  "relative before:pointer-events-none before:absolute before:inset-0 before:bg-[radial-gradient(circle_at_1px_1px,rgba(0,0,0,0.12)_1px,transparent_0)] before:[background-size:18px_18px] before:[mask-image:radial-gradient(ellipse_at_center,black_58%,transparent_100%)] before:content-[''] dark:before:bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.12)_1px,transparent_0)]"

/** The chart before its series: the gridlines, and bars where the axis labels go. No line is drawn: it is data. */
function ChartFramePlaceholder() {
  return (
    <div className={CHART_FRAME_CLASS} style={{ height: CHART_HEIGHT }} data-testid="hero-chart-frame-skeleton">
      <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
        {WIDE_GRIDLINES.map((y) => (
          <line key={`wide-${y}`} className="hidden sm:inline" {...gridline(y)} />
        ))}
        {NARROW_GRIDLINES.map((y) => (
          <line key={`narrow-${y}`} className="sm:hidden" {...gridline(y)} />
        ))}
      </svg>
      {WIDE_GRIDLINES.map((y) => (
        <Skeleton
          key={`wide-label-${y}`}
          className="absolute right-0.5 hidden h-3 w-10 -translate-y-1/2 rounded-xs sm:block"
          style={{ top: y }}
        />
      ))}
      {NARROW_GRIDLINES.map((y) => (
        <Skeleton
          key={`narrow-label-${y}`}
          className="absolute right-0.5 h-3 w-10 -translate-y-1/2 rounded-xs sm:hidden"
          style={{ top: y }}
        />
      ))}
      {/* The date labels along the bottom, across the plot (it stops short of the value labels on the right). */}
      <div className="absolute bottom-1.5 left-0 right-10 flex justify-between sm:right-[58px]">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-3 w-12 rounded-xs" />
        ))}
      </div>
    </div>
  )
}

function gridline(y: number) {
  return {
    x1: "0",
    x2: "100%",
    y1: y,
    y2: y,
    stroke: "hsl(var(--border))",
    strokeOpacity: "0.45",
    strokeDasharray: "2 6",
  }
}

/** MarketHeroChart's metric switch (Deposited, Borrowed, Utilization), the first one selected. */
function MetricTabsCopy({ tabs }: { tabs: readonly string[] }) {
  return (
    <div className="inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5">
      {tabs.map((tab, index) => (
        <button
          key={tab}
          type="button"
          tabIndex={-1}
          className={[
            "flex h-6 min-w-[52px] items-center justify-center rounded-full px-2 text-[10px] font-semibold transition-[color] sm:text-[10.5px]",
            index === 0 ? "bg-muted text-foreground" : "text-foreground/75 hover:text-foreground",
          ].join(" ")}
        >
          {tab}
        </button>
      ))}
    </div>
  )
}

/**
 * MarketHeroChart as the detail heroes draw it (310px, the "strong" figure over the chart's top-left corner, the
 * range pills and the metric switch under it), with bars for the figure, its change line and the axis labels.
 * `figure` is the pressed row's figure, drawn in the figure's own box when known.
 */
export function HeroChartPlaceholder({
  figure,
  ranges,
  activeRange = "1M",
}: {
  figure?: ReactNode
  ranges: readonly ChartRangeOption[]
  activeRange?: ChartRangeOption
}) {
  const { t } = useTranslation()
  return (
    <div className="relative space-y-2">
      <div className="space-y-1.5 absolute left-0 top-0 z-10 -translate-y-0.5">
        <div className="flex items-center gap-2">
          {figure ?? (
            <span className={HERO_FIGURE_CLASS}>
              <TextBar className="h-[1em] w-40" />
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="tabular-nums text-[15px] font-normal">
              <TextBar className="h-[1em] w-28" />
            </span>
          </div>
        </div>
      </div>
      <div data-hero-chart-slot className="relative" style={{ minHeight: CHART_HEIGHT }}>
        <ChartFramePlaceholder />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <ChartRangeSelector activeRange={activeRange} onRangeChange={noop} ranges={ranges} />
        <MetricTabsCopy tabs={[t("Deposited"), t("Borrowed"), t("Utilization")]} />
      </div>
    </div>
  )
}

/** FlatStatsGrid / QuickStatsGrid's grid: a bar for each label and value, in the grid's columns and gaps. */
export function StatsGridPlaceholder({ count, columns = 3 }: { count: number; columns?: 3 | 4 }) {
  return (
    <div
      className={cn(
        "grid w-full grid-cols-2 gap-x-6 gap-y-6 md:gap-x-10",
        columns === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3",
      )}
    >
      {Array.from({ length: count }, (_, index) => (
        <article key={index} className="min-w-0">
          <div className="flex items-center gap-1">
            <span className="text-[13px] font-normal leading-snug text-muted-foreground">
              <TextBar className="h-[1em] w-20" />
            </span>
          </div>
          <div className="mt-1.5 font-data text-[20px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[22px]">
            <TextBar flush className="h-[1em] w-16" />
          </div>
        </article>
      ))}
    </div>
  )
}

/** The Loop page's strip under the chart: its market rates and quick stats, nine in three columns. */
export function LoopStripPlaceholder() {
  return (
    <section className="mb-12 space-y-4">
      <div>
        <StatsGridPlaceholder count={9} />
      </div>
    </section>
  )
}

/** The About text's line boxes: the paragraph is cut at 280 characters, about four lines in the page's column. */
const ABOUT_LINE_WIDTHS = ["w-full", "w-full", "w-11/12", "w-3/5"]

/**
 * AboutNewsSection's top: the About block (heading, text, link chips) and, on Lend and Borrow pages, Key Statistics
 * after it, in the section stack with its dividers.
 */
export function DetailAboutPlaceholder({
  statistics,
}: {
  statistics?: { count: number; titleClassName: string }
}) {
  const { t } = useTranslation()
  return (
    <div className={cn(detailSectionStackClass, "pt-10", "pt-0")}>
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="truncate text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
            <TextBar flush className="h-[1em] w-56" />
          </h2>
        </div>
        <div className="text-[15px] leading-[1.6] text-muted-foreground md:text-[16px]">
          {ABOUT_LINE_WIDTHS.map((width, index) => (
            <div key={index} className="flex h-[1.6em] items-center">
              <Skeleton className={cn("h-[0.75em] rounded-xs", width)} />
            </div>
          ))}
        </div>
        <div>
          <div className="relative -mx-1 flex flex-nowrap items-center gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {["w-36", "w-24", "w-20"].map((width) => (
              <Skeleton key={width} className={cn("h-8 shrink-0 rounded-full", width)} />
            ))}
          </div>
        </div>
      </section>
      {statistics ? (
        <section className="space-y-6">
          <h2 className={statistics.titleClassName}>{t("Key Statistics")}</h2>
          <div className="space-y-10">
            <StatsGridPlaceholder count={statistics.count} />
          </div>
        </section>
      ) : null}
    </div>
  )
}
