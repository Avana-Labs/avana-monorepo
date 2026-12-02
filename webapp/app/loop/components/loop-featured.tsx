"use client"

import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { useMemo, useRef, useState } from "react"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { TokenIcon } from "@/app/components/token-icon"
import { CarouselArrowButtons } from "@/app/components/carousel-arrow-buttons"
import { HowItWorks } from "@/app/components/how-it-works"
import { HIGHLIGHT_CARD_CLASS } from "@/app/components/card-surface-tokens"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { lendSparklinePath } from "@/app/lib/lend-system/read-model"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { MOBILE_EDGE_RAIL_CLASS } from "@/app/lib/ui/horizontal-rail"
import type { LoopFeaturedMarket } from "@/app/lib/loop-system/types"
import { cn } from "@/lib/utils"
import { MorphPart, morphIcon, useMorphSource } from "@/app/components/morph"
import { HighlightCarousel, type HighlightCarouselHandle } from "@/app/components/highlight-carousel"

/**
 * The Loop page's Featured carousel: the card of the former Lend Featured carousel (pair icons, label, APY and a
 * sparkline with a hover tooltip), with each market's Net APY at max leverage and its history.
 */

type HoverState = { marketId: string; pointIndex: number; tooltipLeft: number }

const GRAPH_WIDTH = 396
const GRAPH_HEIGHT = 72
const GRAPH_PADDING_Y = 8
const POINT_TIME = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

function parsePathPoints(path: string) {
  return Array.from(path.matchAll(/[ML]([\d.]+),([\d.]+)/g), (match) => ({ x: Number(match[1]), y: Number(match[2]) }))
}

/** The sparkline path scaled into the graph box, with vertical padding; a flat line sits in the middle. */
function graphOf(values: readonly number[]) {
  const points = parsePathPoints(lendSparklinePath(values))
  const ys = points.map((point) => point.y)
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)]
  const inner = GRAPH_HEIGHT - GRAPH_PADDING_Y * 2
  const scaled = points.map((point) => ({
    x: point.x,
    y: maxY === minY ? GRAPH_HEIGHT / 2 : GRAPH_PADDING_Y + ((point.y - minY) / (maxY - minY)) * inner,
  }))
  const path = scaled.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y.toFixed(3)}`).join("")
  return { path, points: scaled }
}

const formatPct = (value: number) => `${value.toFixed(2)}%`

function HoverTooltip({ market, pointIndex, left }: { market: LoopFeaturedMarket; pointIndex: number; left: number }) {
  const { t } = useTranslation()
  const value = market.series.values[pointIndex]
  const timestamp = market.series.timestamps[pointIndex]
  if (value === undefined) return null
  return (
    <div
      className="pointer-events-none absolute top-[10px] z-30 w-[168px] -translate-x-1/2 rounded-radius-sm border border-border bg-card/95 px-2.5 py-2 text-foreground shadow-md backdrop-blur-sm dark:border-white/15 dark:bg-[#1b1b1c]/95"
      style={{ left }}
    >
      {/* A seeded line repeats today's value, so it carries no date. */}
      {!market.series.seeded && timestamp !== undefined ? (
        <div className="mb-2 border-b border-border pb-2 text-[10px] font-medium text-muted-foreground dark:border-white/10">
          {POINT_TIME.format(timestamp * 1000)}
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
}: {
  market: LoopFeaturedMarket
  hover: HoverState | null
  onHover: (state: HoverState) => void
  onLeave: () => void
  eager: boolean
}) {
  const { t } = useTranslation()
  const graph = useMemo(() => graphOf(market.series.values), [market.series.values])
  const activeIndex = hover?.marketId === market.marketId ? hover.pointIndex : null
  const point = activeIndex == null ? null : graph.points[activeIndex]
  const stroke = market.netApyPct < 0 ? "#f87171" : "#58d89a"
  const morph = useMorphSource({
    href: market.href,
    // The detail hero's own title, so the hero-first loading state already shows the final text.
    title: translateLoopMarketTitle(t, market.pairLabel, market.debtSymbol),
    icons: [morphIcon(market.token0Symbol), morphIcon(market.token1Symbol)],
    series: market.series.values,
  })

  return (
    <MorphPart morphKey={morph.morphKey} part="surface" on={morph.on}>
    <MarketDetailLink
      showPendingUnderline
      {...morph.handlers}
      data-carousel-card
      data-featured-card={market.marketId}
      data-series-seeded={market.series.seeded ? "true" : undefined}
      href={market.href}
      prefetch={false}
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
      className={cn(HIGHLIGHT_CARD_CLASS, "h-[176px] w-[min(372px,calc(100vw-2rem))] snap-start")}
    >
      <div className="absolute left-6 right-6 top-6 z-10 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 items-center">
            <MorphPart morphKey={morph.morphKey} part="icon" on={morph.on}>
              <TokenIcon symbol={market.token0Symbol} size="lg" eager={eager} />
            </MorphPart>
            <MorphPart morphKey={morph.morphKey} part="icon-2" on={morph.on}>
              <TokenIcon symbol={market.token1Symbol} size="lg" eager={eager} className="-ml-3" />
            </MorphPart>
          </span>
          <div className="min-w-0">
            <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
              <div className="truncate text-[16px] font-normal tracking-normal">{market.pairLabel}</div>
            </MorphPart>
            <div className="truncate text-[13px] text-muted-foreground">
              {t("Debt")} · {formatTokenDisplaySymbol(market.debtSymbol)}
            </div>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className={cn("text-[15px] font-normal tracking-normal", market.netApyPct < 0 && "text-destructive")}>
            {formatPct(market.netApyPct)}
          </div>
          <div className="mt-1 text-[13px] text-muted-foreground dark:text-white/48">{t("Net APY")}</div>
        </div>
      </div>

      {activeIndex != null ? <HoverTooltip market={market} pointIndex={activeIndex} left={hover!.tooltipLeft} /> : null}

      <MorphPart morphKey={morph.morphKey} part="chart" on={morph.on}>
      <div className="pointer-events-none absolute inset-x-4 bottom-3 top-[98px]">
        {point ? (
          <>
            <span
              className="absolute bottom-0 top-0 z-10 w-px bg-card/48"
              style={{ left: `${(point.x / GRAPH_WIDTH) * 100}%` }}
            />
            <span
              className="absolute z-20 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#1c1c1d] ring-1 ring-white/15"
              style={{ left: `${(point.x / GRAPH_WIDTH) * 100}%`, top: `${(point.y / GRAPH_HEIGHT) * 100}%` }}
            >
              <span
                className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ backgroundColor: stroke }}
              />
            </span>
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
      </MorphPart>
    </MarketDetailLink>
    </MorphPart>
  )
}

export function LoopFeatured({ markets }: { markets: readonly LoopFeaturedMarket[] }) {
  const { t } = useTranslation()
  const [hover, setHover] = useState<HoverState | null>(null)
  const carouselRef = useRef<HighlightCarouselHandle>(null)
  if (markets.length === 0) return null

  return (
    <section className="mt-7">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className="mt-1 text-[22px] font-normal tracking-[-0.01em] text-foreground md:text-[24px]">
          {t("Featured")}
        </h2>
        <div className="flex items-center gap-2.5">
          <HowItWorks topic="loop" className="hidden md:inline-flex" />
          <CarouselArrowButtons
            canPrev
            canNext
            onPrev={() => carouselRef.current?.step(-1)}
            onNext={() => carouselRef.current?.step(1)}
            prevLabel={t("Previous featured")}
            nextLabel={t("Next featured")}
          />
        </div>
      </div>
      <div data-testid="loop-featured-rail" className={MOBILE_EDGE_RAIL_CLASS} onMouseLeave={() => setHover(null)}>
        <HighlightCarousel
          ref={carouselRef}
          syncKey="loop-featured"
          gapClassName="gap-3"
          // About 12 s per card keeps the scroll at the same unhurried pace however many loops are featured.
          durationSeconds={Math.max(38, markets.length * 12)}
          renderSequence={() =>
            markets.map((market, index) => (
              <FeaturedLoopCard
                key={market.marketId}
                market={market}
                hover={hover}
                onHover={setHover}
                onLeave={() => setHover(null)}
                eager={index < 3}
              />
            ))
          }
        />
      </div>
    </section>
  )
}
