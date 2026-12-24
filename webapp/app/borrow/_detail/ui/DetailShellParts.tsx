"use client"

import type { ReactNode } from "react"
import { Skeleton, SkeletonText } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import {
  chainIconSrc,
  IDENTITY_LOGO_CLASS,
  IDENTITY_NEUTRAL_CHIP_CLASS,
  IDENTITY_ROW_CLASS,
  IDENTITY_NETWORK_CHIP_CLASS,
  IDENTITY_TONED_CHIP_CLASS,
  useIdentityNetworkName,
  useIdentityNetworkTone,
} from "@/app/components/hero-contract-line"
import { identityToneStyle } from "@/app/lib/detail-page/identity-tones"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import type { DetailProduct } from "./DetailPageFrame"
import { HERO_TITLE_PHONE_TAG_CLASS } from "./DetailHeroLayout"
import { ChartRangeSelector } from "@/app/components/charts/chart-range-selector"
import { CHART_CONTROLS_ROW_CLASS, CHART_TAB_CLASS, type ChartRangeOption } from "@/app/components/charts/types"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HERO_LABEL_CLASS, SECTION_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { STAT_VALUE_CLASS } from "@/app/lib/ui/stat-value-size"
import {
  KEY_STATS_CARD_CLASS,
  KEY_STATS_GROUP_COLUMNS,
  KEY_STATS_HERO_GRID_CLASS,
  KEY_STATS_ROW_CLASS,
} from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"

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

/**
 * A fact chip of the identity row with a grey bar where its text goes. A venue chip is a tinted chip with its logo's
 * box first, as the page's (its colour is not known yet, so the tint is grey); a fee tier chip is neutral.
 */
function IdentityChipBar({ kind, className }: { kind: FactChipBar["kind"]; className: string }) {
  if (kind === "fee") {
    return (
      <span className={IDENTITY_NEUTRAL_CHIP_CLASS}>
        <Skeleton className={cn("h-3 rounded-xs", className)} />
      </span>
    )
  }
  return (
    <span className={IDENTITY_TONED_CHIP_CLASS} style={identityToneStyle("neutral")}>
      <Skeleton className={IDENTITY_LOGO_CLASS} />
      <Skeleton className={cn("h-3 rounded-xs", className)} />
    </span>
  )
}

/**
 * A short contract address as the address chip writes it (shortContractAddress): "0x1234…abcd". The shape is drawn
 * by CSS (`.short-address-shape::before`, globals.css), never written into the page: a shell whose text held a zero
 * address read as the market's own, with nothing above it, until the data came in (Sepolia Loop, B3).
 */
export const SHORT_ADDRESS_SHAPE_CLASS = "short-address-shape"

/**
 * The address chip before the address is known: its short address laid out but not shown (the text's own width), the
 * copy button's box and, on a network with an explorer, the explorer link's box. Every detail page has the chip; a
 * Sandbox market's simulated address has no explorer link, nor has Anvil's.
 */
function AddressChipPlaceholder({ explorer }: { explorer: boolean }) {
  return (
    <span className={cn(IDENTITY_NEUTRAL_CHIP_CLASS, "pr-1")}>
      <span className="font-data tabular-nums">
        <SkeletonText className={SHORT_ADDRESS_SHAPE_CLASS}>{null}</SkeletonText>
      </span>
      <span className="inline-flex size-5" />
      {explorer ? <span className="-ml-0.5 inline-flex size-5" /> : null}
    </span>
  )
}

/**
 * Whether the page's address chip ends with an explorer link: on the public testnets, and on real chains (no network
 * modes); never on the Sandbox, whose addresses are simulated, or on Anvil.
 */
function hasExplorer(mode: string | null) {
  return mode === null || mode === "ethereum-sepolia" || mode === "base-sepolia"
}

/** One fact chip of the shell's identity row: a venue (logo, then text) or a fee tier, and its text's width. */
type FactChipBar = { kind: "venue" | "fee"; width: string }

/**
 * The fact chips each page's identity row lists after the network, as the pages draw them on the Sandbox (3 Dec 2026):
 * Lend's market (Avana's mark, then "Earn"), a Borrow pool's venue and fee tier (Uniswap's mark, then "v3 Blue-Chip";
 * "0.30%"), a Loop's venue (Avana's mark, then "Sandbox Loop"); a Borrow asset shows the network alone. Each bar is its
 * chip's text, in the row's 12px Diatype (24, 68, 33 and 76px): the chip adds 8px on each side, and a venue its 14px
 * logo and a 4px gap.
 */
export const FACT_CHIP_BARS: Record<DetailProduct, readonly FactChipBar[]> = {
  lend: [],
  asset: [],
  pool: [{ kind: "venue", width: "w-[68px]" }],
  loop: [],
}

/**
 * HeroContractLine, the identity row: the network chip (the selected mode is known before the data, and with it the
 * chip's name and colour; the market's chain icon is not, so the generic network mark stands in), the fact chips, then
 * the address chip. Every chip and the row are one chip tall (h-6, min-h-6), as on the page, so the panel and the chart
 * under the row start where the page's do. On a phone the row wraps chip by chip: the chips here are the pages' own
 * widths, so the row wraps where the page's does (QA, 3 Dec 2026: the shell's wider bars wrapped its row onto a second
 * line at 390px where the page's fit on one, and everything under it moved up 30px when the page came in).
 */
export function HeroContractLinePlaceholder({ product }: { product: DetailProduct }) {
  const network = useIdentityNetworkName("")
  const tone = useIdentityNetworkTone("")
  const mode = useNetworkMode()
  return (
    <div className={IDENTITY_ROW_CLASS} data-testid="detail-contract-line-skeleton">
      {/* A phone's Loop row starts with its title's "Borrow GHO" (HeroTitlePhoneTag, C25). */}
      {product === "loop" ? (
        <span className={HERO_TITLE_PHONE_TAG_CLASS}>
          <Skeleton className="h-3 w-[72px] rounded-xs" />
        </span>
      ) : null}
      {/* Hidden on a phone, as on every detail page; from sm it shows. */}
      <span className={IDENTITY_NETWORK_CHIP_CLASS} style={identityToneStyle(tone)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a tiny local network mark at a fixed box */}
        <img src={chainIconSrc("")} alt="" aria-hidden="true" width={14} height={14} className={IDENTITY_LOGO_CLASS} />
        {network ? <span>{network}</span> : <Skeleton className="h-3 w-12 rounded-xs" />}
      </span>
      {FACT_CHIP_BARS[product].map((bar) => (
        <IdentityChipBar key={bar.width} kind={bar.kind} className={bar.width} />
      ))}
      <AddressChipPlaceholder explorer={hasExplorer(mode)} />
    </div>
  )
}

/**
 * The hero figure's text box (HeroBalanceDisplay, "strong"): a known figure is drawn in it, otherwise a bar. The
 * figure's own `leading-none` is dropped there by the class merge (its font size wins), so the line keeps the page's
 * 1.5 line height; the copy does the same.
 */
export const HERO_FIGURE_CLASS =
  "min-w-0 text-foreground text-[29px] font-normal tracking-[-0.015em] sm:text-[32px] md:text-[34px]"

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
  // As ChartMetricSelector: four or more (Loop's) never wrap a label, and scroll on a phone.
  const tight = tabs.length >= 4
  return (
    <div
      className={cn(
        "inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5",
        tight && "min-w-0 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden",
      )}
    >
      {tabs.map((tab, index) => (
        <button
          key={tab}
          type="button"
          tabIndex={-1}
          className={cn(
            CHART_TAB_CLASS,
            tight && "shrink-0 gap-1 whitespace-nowrap px-1.5 max-sm:px-[5px] max-sm:text-[11px]",
            index === 0 ? "bg-muted text-foreground" : "text-foreground/75 hover:text-foreground",
          )}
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
  metricTabs,
}: {
  figure?: ReactNode
  ranges: readonly ChartRangeOption[]
  activeRange?: ChartRangeOption
  /** The page's own chart tabs (a Borrow asset page leads with its Spoke's borrows); Deposited / Borrowed / Utilization by default. */
  metricTabs?: readonly string[]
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
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 items-center gap-1 whitespace-nowrap">
            <span className="min-w-0 tabular-nums text-[15px] font-normal">
              <TextBar className="h-[1em] w-28" />
            </span>
          </div>
        </div>
      </div>
      <div data-hero-chart-slot className="relative" style={{ minHeight: CHART_HEIGHT }}>
        <ChartFramePlaceholder />
      </div>
      <div className={cn("mt-3", CHART_CONTROLS_ROW_CLASS)}>
        <MetricTabsCopy tabs={(metricTabs ?? ["Deposited", "Borrowed", "Utilization"]).map((tab) => t(tab))} />
        <ChartRangeSelector activeRange={activeRange} onRangeChange={noop} ranges={ranges} compactOnPhone />
      </div>
    </div>
  )
}

/** FlatStatsGrid / QuickStatsGrid's grid: a bar for each label and value, in the grid's columns and gaps. */
export function StatsGridPlaceholder({
  count,
  columns = 3,
  premiumAt,
}: {
  count: number
  columns?: 3 | 4
  /** The figure with the green risk-premium line under it (Supply / Borrow APY), drawn as the page's 13px line. */
  premiumAt?: number
}) {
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
          {index === premiumAt ? (
            <div className="mt-1 font-data text-[13px] tabular-nums rtl:text-right">
              <TextBar className="h-[0.85em] w-20" />
            </div>
          ) : null}
        </article>
      ))}
    </div>
  )
}

/** The About text's line boxes: the paragraph is cut at 280 characters, about four lines in the page's column. */
const ABOUT_LINE_WIDTHS = ["w-full", "w-full", "w-11/12", "w-3/5"]

/**
 * The About link chips as the Sandbox pages draw them (3 Dec 2026): the token's address chip (~150px), the explorer
 * chip (~100px) and two labelled contract chips ("Vault 0x…", ~230px; "Staking 0x…" or "Risk Manager 0x…", 240px and
 * up). The row wraps (AboutCard), so the bars are the chips' widths and wrap where the page's chips do: three lines at
 * 390px, two at 768px and in the desktop column.
 */
const ABOUT_CHIP_WIDTHS = ["w-36", "w-24", "w-56", "w-64"]

/**
 * A detail page's Key Statistics in the shell: its title class and figure count, and, on a page with more than four
 * figures (KeyStatisticsPanel, L10), the rows of each group in the card under the top row of four.
 */
export type DetailStatisticsShell = {
  count: number
  titleClassName: string
  columns?: 3 | 4
  cardGroups?: readonly number[]
  /** The figure the page draws its green risk-premium line under. */
  premiumAt?: number
}

/** KeyStatisticsPanel in the shell: the top row's figures, then the card's group labels and rows. */
function KeyStatsPanelPlaceholder({ count, cardGroups }: { count: number; cardGroups: readonly number[] }) {
  return (
    <>
      <div className={KEY_STATS_HERO_GRID_CLASS}>
        {Array.from({ length: count }, (_, index) => (
          <article key={index} className="min-w-0">
            {/* The page's label line is 20px (its text and info icon), not the bar's 14px. */}
            <div className={cn("flex min-h-5 items-center gap-1", HERO_LABEL_CLASS)}>
              <TextBar className="h-[1em] w-20" />
            </div>
            {/* In the page's order: its 20px size comes after STAT_VALUE_CLASS, so the class merge drops leading-none
                and the figure's line is 28px. */}
            <div className={cn("mt-2 text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
              <TextBar flush className="h-[1em] w-16" />
            </div>
          </article>
        ))}
      </div>
      <div className={cn(KEY_STATS_CARD_CLASS, KEY_STATS_GROUP_COLUMNS[Math.min(cardGroups.length, 3)])}>
        {cardGroups.map((rows, group) => (
          <section key={group} className="min-w-0">
            <h3 className={cn("mb-1", STAT_LABEL_CLASS)}>
              <TextBar className="h-[1em] w-24" />
            </h3>
            <div>
              {Array.from({ length: rows }, (_, row) => (
                <div key={row} className={KEY_STATS_ROW_CLASS}>
                  <TextBar className="h-3 w-24" />
                  <TextBar className="h-3 w-12" />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  )
}

/**
 * AboutNewsSection's top: the About block (heading, text, link chips) and, on Lend, Borrow and Loop pages, Key
 * Statistics after it, in the section stack with its dividers.
 */
export function DetailAboutPlaceholder({
  statistics,
  title,
  wideLines = 4,
}: {
  statistics?: DetailStatisticsShell
  title?: string
  /** The text's lines from sm up, where it is not folded: 5 on token pages, 6 on pool and Loop pages (about 500 characters). */
  wideLines?: number
}) {
  const { t } = useTranslation()
  return (
    <div className={cn(detailSectionStackClass, "pt-10", "pt-0")}>
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          {/* The page's own heading when the name is known (a row or an earlier visit named it). */}
          <h2 className={cn("min-w-0 break-words", SECTION_TITLE_CLASS)}>{title ?? <TextBar flush className="h-[1em] w-56" />}</h2>
        </div>
        <div className="text-[15px] leading-[1.6] text-muted-foreground md:text-[16px]">
          {ABOUT_LINE_WIDTHS.map((width, index) => (
            <div key={index} className="flex h-[1.6em] items-center">
              <Skeleton className={cn("h-[0.75em] rounded-xs", width)} />
            </div>
          ))}
          {/* Wider screens show the whole text: its lines after the fourth. */}
          {Array.from({ length: Math.max(0, wideLines - ABOUT_LINE_WIDTHS.length) }, (_, index) => (
            <div key={`wide-${index}`} className="hidden h-[1.6em] items-center sm:flex">
              <Skeleton
                className={cn(
                  "h-[0.75em] rounded-xs",
                  index === wideLines - ABOUT_LINE_WIDTHS.length - 1 ? "w-2/5" : "w-full",
                )}
              />
            </div>
          ))}
          {/* A phone folds the text after four lines behind its own Show more line (AboutCard, C28). */}
          <div className="mt-1 flex h-[1.6em] items-center sm:hidden">
            <Skeleton className="h-[0.75em] w-20 rounded-xs" />
          </div>
        </div>
        <div>
          <div className="relative flex flex-wrap items-center gap-2">
            {ABOUT_CHIP_WIDTHS.map((width) => (
              <Skeleton key={width} className={cn("h-8 shrink-0 rounded-full", width)} />
            ))}
          </div>
        </div>
      </section>
      {statistics ? (
        <section className="space-y-6">
          <h2 className={statistics.titleClassName}>{t("Key statistics")}</h2>
          {statistics.cardGroups ? (
            <KeyStatsPanelPlaceholder count={statistics.count} cardGroups={statistics.cardGroups} />
          ) : (
            <div className="space-y-10">
              <StatsGridPlaceholder count={statistics.count} columns={statistics.columns} premiumAt={statistics.premiumAt} />
            </div>
          )}
        </section>
      ) : null}
    </div>
  )
}
