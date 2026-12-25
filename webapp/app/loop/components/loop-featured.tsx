"use client"

import { fixedDigits, formatDate } from "@/app/lib/format"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { TokenIcon } from "@/app/components/token-icon"
import { CarouselArrowButtons } from "@/app/components/carousel-arrow-buttons"
import { HIGHLIGHT_CARD_CLASS } from "@/app/components/card-surface-tokens"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { lendSparklinePath } from "@/app/lib/lend-system/read-model"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { MOBILE_EDGE_RAIL_CLASS } from "@/app/lib/ui/horizontal-rail"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import type { LoopFeaturedMarket } from "@/app/lib/loop-system/types"
import { cn } from "@/lib/utils"
import { HighlightCarousel, type HighlightCarouselHandle } from "@/app/components/highlight-carousel"
import { shownBelow, shownFrom, useWindowTier } from "@/app/lib/ui/use-window-tier"

/**
 * The Loop page's Featured carousel: the card of the former Lend Featured carousel (pair icons, label, APY and a
 * sparkline with a hover tooltip), with each market's Net APY at max leverage and its history.
 */

type HoverState = { marketId: string; pointIndex: number; tooltipLeft: number }

const GRAPH_WIDTH = 396
const GRAPH_HEIGHT = 72
const GRAPH_PADDING_Y = 8
const POINT_TIME = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const

function parsePathPoints(path: string) {
  return Array.from(path.matchAll(/[ML]([\d.]+),([\d.]+)/g), (match) => ({ x: Number(match[1]), y: Number(match[2]) }))
}

/** The sparkline path in the graph box: the series from its low to its high over the box height, with padding. */
function graphOf(values: readonly number[]) {
  const xs = parsePathPoints(lendSparklinePath(values)).map((point) => point.x)
  const finite = values.filter((value) => Number.isFinite(value))
  const [min, max] = [Math.min(...finite), Math.max(...finite)]
  const inner = GRAPH_HEIGHT - GRAPH_PADDING_Y * 2
  const scaled = xs.map((x, index) => ({
    x,
    y: max === min ? GRAPH_HEIGHT / 2 : GRAPH_PADDING_Y + ((max - values[index]!) / (max - min)) * inner,
  }))
  const path = scaled.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y.toFixed(3)}`).join("")
  return { path, points: scaled }
}

/** Every Featured card's line is Avana cyan. */
function strokeOf(_index: number, _netApyPct: number) {
  return "hsl(var(--brand))"
}

const formatPct = (value: number) => `${fixedDigits(value, 2)}%`

function HoverTooltip({ market, pointIndex, left }: { market: LoopFeaturedMarket; pointIndex: number; left: number }) {
  const { t } = useTranslation()
  const value = market.series.values[pointIndex]
  const timestamp = market.series.timestamps[pointIndex]
  if (value === undefined) return null
  return (
    // Under the pair and its rate, which it covered from the card's top.
    <div
      className="pointer-events-none absolute top-[82px] z-30 w-[168px] -translate-x-1/2 rounded-radius-sm border border-border bg-card/95 px-2.5 py-2 text-foreground shadow-md backdrop-blur-sm dark:border-white/15 dark:bg-[#1b1b1c]/95"
      style={{ left }}
    >
      {/* A seeded line repeats today's value, so it carries no date. */}
      {!market.series.seeded && timestamp !== undefined ? (
        <div className="mb-2 border-b border-border pb-2 text-[10px] font-medium text-muted-foreground dark:border-white/10">
          {formatDate(timestamp * 1000, POINT_TIME)}
        </div>
      ) : null}
      <div className="flex items-center justify-between text-[10px]">
        <span className={cn("flex items-center gap-1.5", value < 0 ? "text-destructive" : "text-success")}>
          <span className="size-2 rounded-full bg-emerald-500 dark:bg-[#73dca9]" />
          {t("Net APY")}
        </span>
        <span className="font-medium text-foreground">{formatPct(value)}</span>
      </div>
    </div>
  )
}

function FeaturedLoopCard({
  market,
  hover,
  onHover,
  onLeave,
  eager,
  index,
  interactive,
  layout = "rail",
}: {
  market: LoopFeaturedMarket
  hover: HoverState | null
  onHover: (state: HoverState) => void
  onLeave: () => void
  eager: boolean
  index: number
  /** False on the carousel's hidden second copy: its card stays clickable but leaves the tab order. */
  interactive: boolean
  /** The desktop grid's card fills its column; the rail's card keeps the carousel's own width. */
  layout?: "rail" | "grid"
}) {
  const { t } = useTranslation()
  const graph = useMemo(() => graphOf(market.series.values), [market.series.values])
  const activeIndex = hover?.marketId === market.marketId ? hover.pointIndex : null
  const point = activeIndex == null ? null : graph.points[activeIndex]
  const stroke = strokeOf(index, market.netApyPct)
  // Featured cards do not morph: only the markets table below flies into the detail hero.

  return (
    <MarketDetailLink
      data-carousel-card
      data-featured-card={market.marketId}
      data-series-seeded={market.series.seeded ? "true" : undefined}
      href={market.href}
      prefetch={false}
      tabIndex={interactive ? undefined : -1}
      onMouseLeave={onLeave}
      onMouseMove={(event) => {
        if (graph.points.length < 2) return
        const bounds = event.currentTarget.getBoundingClientRect()
        const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
        onHover({
          marketId: market.marketId,
          pointIndex: Math.round(ratio * (graph.points.length - 1)),
          tooltipLeft: Math.max(84, Math.min(bounds.width - 84, event.clientX - bounds.left)),
        })
      }}
      className={cn(
        HIGHLIGHT_CARD_CLASS,
        "h-[176px] rtl:[direction:rtl]",
        layout === "grid" ? "w-full min-w-0" : "w-[var(--whole-card-w,min(372px,calc(100vw-2rem)))] snap-start",
      )}
    >
      <div className="absolute left-6 right-6 top-6 z-10 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 items-center">
              <TokenIcon symbol={market.token0Symbol} size="lg" eager={eager} />
              <TokenIcon symbol={market.token1Symbol} size="lg" eager={eager} className="-ms-3" />
          </span>
          <div className="min-w-0">
              <div className="truncate text-[16px] font-normal tracking-normal">{market.pairLabel}</div>
            <div className="truncate text-[13px] text-muted-foreground">
              {t("Debt")} · {formatTokenDisplaySymbol(market.debtSymbol)}
            </div>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className={cn("text-[15px] font-normal tracking-normal", market.netApyPct < 0 && "text-destructive")}>
            {formatPct(market.netApyPct)}
          </div>
          <div className="mt-1 text-[13px] text-muted-foreground dark:text-white/48">
            {t("Net APY")}
          </div>
        </div>
      </div>

      {activeIndex != null ? <HoverTooltip market={market} pointIndex={activeIndex} left={hover!.tooltipLeft} /> : null}

      <div className="pointer-events-none absolute inset-x-4 bottom-3 top-[98px]">
        {point ? (
          <>
            <span
              className="absolute bottom-0 top-0 z-10 w-px bg-card/48"
              style={{ left: `${(point.x / GRAPH_WIDTH) * 100}%` }}
            />
            <span
              className="absolute z-20 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card"
              style={{
                left: `${(point.x / GRAPH_WIDTH) * 100}%`,
                top: `${(point.y / GRAPH_HEIGHT) * 100}%`,
                backgroundColor: stroke,
              }}
            />
          </>
        ) : null}
        <svg viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`} preserveAspectRatio="none" className="h-full w-full">
          <path
            d={graph.path}
            fill="transparent"
            stroke={stroke}
            strokeWidth="1.25"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    </MarketDetailLink>
  )
}

/**
 * One pass of the carousel, at the old Sandbox's pace: its Featured and Trending rows scrolled three 372px cards in
 * 38 s (about 30 px/s). The same seconds per card hold that pace however many loops are featured, and never faster.
 */
export function featuredCarouselSeconds(cardCount: number): number {
  return Math.max(38, cardCount * (38 / 3))
}

/** The desktop grid shows this many featured loops, the count of Borrow's Trending cards. */
export const LOOP_FEATURED_GRID_CARDS = 3

export function LoopFeatured({ markets }: { markets: readonly LoopFeaturedMarket[] }) {
  const { t } = useTranslation()
  const [hover, setHover] = useState<HoverState | null>(null)
  // The page stays mounted while hidden, and a card left by a click gets no mouseleave: its chart tooltip was still on
  // when the visitor came back. It clears when the page is hidden.
  useLayoutEffect(() => () => setHover(null), [])
  const carouselRef = useRef<HighlightCarouselHandle>(null)
  // Only the layout this window shows is drawn (both in the server's HTML, where CSS picks): the grid from 1024, the
  // moving rail and its arrows below.
  const tier = useWindowTier()
  const grid = shownFrom(tier, "lg")
  const rail = shownBelow(tier, "lg")
  if (markets.length === 0) return null

  return (
    <section className="mt-7">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className={SECTION_TITLE_CLASS}>
          {t("Featured")}
        </h2>
        {/* From 1024 up the cards sit in a grid, whole: no arrows and no sideways movement (Borrow's Trending rule). */}
        {rail ? (
          <div className="flex items-center gap-2.5 lg:hidden">
            <CarouselArrowButtons
              canPrev
              canNext
              onPrev={() => carouselRef.current?.step(-1)}
              onNext={() => carouselRef.current?.step(1)}
              prevLabel={t("Previous featured")}
              nextLabel={t("Next featured")}
            />
          </div>
        ) : null}
      </div>
      {grid ? (
      <div
        data-testid="loop-featured-grid"
        className="hidden gap-3 lg:grid lg:grid-cols-3"
        onMouseLeave={() => setHover(null)}
      >
        {markets.slice(0, LOOP_FEATURED_GRID_CARDS).map((market, index) => (
          <FeaturedLoopCard
            key={market.marketId}
            market={market}
            hover={hover}
            onHover={setHover}
            onLeave={() => setHover(null)}
            eager
            index={index}
            interactive
            layout="grid"
          />
        ))}
      </div>
      ) : null}
      {rail ? (
      <div
        data-testid="loop-featured-rail"
        className={cn(MOBILE_EDGE_RAIL_CLASS, "lg:hidden")}
        onMouseLeave={() => setHover(null)}
      >
        <HighlightCarousel
          ref={carouselRef}
          syncKey="loop-featured"
          wholeCards
          gapClassName="gap-3"
          durationSeconds={featuredCarouselSeconds(markets.length)}
          renderSequence={(interactive) =>
            markets.map((market, index) => (
              <FeaturedLoopCard
                key={market.marketId}
                market={market}
                hover={hover}
                onHover={setHover}
                onLeave={() => setHover(null)}
                eager={index < 3}
                index={index}
                interactive={interactive}
              />
            ))
          }
        />
      </div>
      ) : null}
    </section>
  )
}
