"use client"

import Link from "next/link"
import { Component, useState, type PointerEvent, type ReactNode } from "react"
import { TokenIcon } from "@/app/components/token-icon"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LIST_CAPTION_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import {
  HOT_MARKET_LIMIT,
  hotMarketCaption,
  sparklinePath,
  sparklinePointAt,
  type HotMarket,
  type HotMarketProduct,
  type SparklinePoint,
} from "./hot-markets-model"
import { useHotMarkets } from "./use-hot-markets"

const SPARK_WIDTH = 56
const SPARK_HEIGHT = 22
const TONE_UP = "#58d89a"
const TONE_DOWN = "#f0444c"

/**
 * The rows' sizes: each row's fixed height, loaded or not, so the card never changes height when its markets arrive,
 * its icon and a pair's two icons, the second one `pairOffset` in. "large" steps each up one (P31, Portfolio's rail
 * beside its compact chart): the market tables' 72px rows and 36px icons, a pair's icons overlapping by the same 16px.
 */
const ROW_SIZES = {
  default: { row: "flex h-16 items-center gap-3 px-5", icon: "size-8", pair: "h-8 w-12", pairOffset: "left-4" },
  large: { row: "flex h-[72px] items-center gap-3 px-5", icon: "size-9", pair: "h-9 w-14", pairOffset: "left-5" },
} as const

type RowSize = (typeof ROW_SIZES)[keyof typeof ROW_SIZES]

type HotMarketsCardProps = {
  products?: readonly HotMarketProduct[]
  limit?: number
  className?: string
  /** The rows' size (ROW_SIZES); the default keeps 64px rows with 32px icons. */
  rowSize?: keyof typeof ROW_SIZES
}

/**
 * Hot markets, on Portfolio 2's rail: the top active markets by APY, each with its icon and trend. By default it ranks
 * every product (Loop, Borrow pools, Umbrella and Lend; each product's best first) and lists the top four (P34b). `products`
 * narrows the ranking (`products={["lend"]}`), `limit` changes the count. Square corners, no shadow. A failing read
 * leaves the card empty, never the page broken.
 */
export function HotMarketsCard(props: HotMarketsCardProps) {
  return (
    <HotMarketsBoundary fallback={<HotMarketsFrame {...props} markets={[]} loading={false} />}>
      <HotMarketsLive {...props} />
    </HotMarketsBoundary>
  )
}

function HotMarketsLive(props: HotMarketsCardProps) {
  const { markets, loading } = useHotMarkets(props.products, props.limit)
  return <HotMarketsFrame {...props} markets={markets} loading={loading} />
}

class HotMarketsBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function HotMarketsFrame({
  limit = HOT_MARKET_LIMIT,
  className,
  rowSize = "default",
  markets,
  loading,
}: HotMarketsCardProps & { markets: readonly HotMarket[]; loading: boolean }) {
  const { t } = useTranslation()
  const size = ROW_SIZES[rowSize]
  return (
    <section
      className={cn("overflow-hidden rounded-radius-card border border-border bg-background", className)}
      aria-labelledby="hot-markets-title"
      aria-busy={loading || undefined}
      data-testid="hot-markets"
    >
      <div className="flex h-12 items-center border-b border-border px-5">
        <div className="flex min-w-0 items-baseline gap-2">
          {/* The app's card-title size (as the Activity card below it): a card header, not a page section heading. */}
          <h2 id="hot-markets-title" className="text-[15px] font-medium text-foreground">
            {t("Hot markets")}
          </h2>
          <span className="whitespace-nowrap text-[12px] text-muted-foreground">
            {t("Top {count} by APY").replace("{count}", String(loading ? limit : markets.length || limit))}
          </span>
          {/* Preview (M34): one label for the card while a row shows its preview, so each row keeps to one line (P17). */}
          {!loading && markets.some((market) => market.preview) ? (
            <span className={cn(STAT_LABEL_CLASS, "whitespace-nowrap")} data-preview-label="">
              {t("Preview")}
            </span>
          ) : null}
        </div>
      </div>
      {loading ? (
        <ul className="divide-y divide-border" aria-hidden>
          {Array.from({ length: limit }, (_, index) => (
            <li key={index}>
              <HotMarketRowSkeleton size={size} />
            </li>
          ))}
        </ul>
      ) : markets.length === 0 ? (
        <p className="px-5 py-6 text-[13px] text-muted-foreground">{t("No markets to show yet.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {markets.map((market) => (
            <li key={`${market.product}:${market.id}`}>
              <HotMarketRow market={market} size={size} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** One row's placeholder while the markets load: the icon, the name over its caption, the trend, the APY. */
function HotMarketRowSkeleton({ size }: { size: RowSize }) {
  return (
    <div className={size.row}>
      <Skeleton className={cn("shrink-0 rounded-full", size.icon)} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-20 rounded-xs" />
        <Skeleton className="h-3 w-14 rounded-xs" />
      </div>
      <Skeleton className="h-[22px] w-14 rounded-xs" />
      <Skeleton className="h-3.5 w-11 rounded-xs" />
    </div>
  )
}

/** The market's token, or its pair overlapped, with the icons the market lists and Activity use. */
function MarketIcon({ symbols, size }: { symbols: readonly string[]; size: RowSize }) {
  const [first, second] = symbols
  if (!first) return <span className={cn("shrink-0 rounded-full bg-muted", size.icon)} aria-hidden />
  if (!second) return <TokenIcon symbol={first} size="md" className={cn("shrink-0", size.icon)} />
  return (
    <span className={cn("relative inline-flex shrink-0 items-center", size.pair)} aria-hidden>
      <TokenIcon symbol={first} size="md" className={cn("absolute left-0 top-0 z-10", size.icon)} />
      <TokenIcon symbol={second} size="md" className={cn("absolute top-0", size.pairOffset, size.icon)} />
    </span>
  )
}

/**
 * One market: its icon, its name (the pair or token alone) over a muted caption (P34b: a Lend or Umbrella token's
 * price, a pool's or Loop's deposits), its APY trend, then its APY. The trend's tone says up or down. The name is short
 * by design (`HotMarket.name`), so it fits the rail and a phone with no ellipsis. Pointing at the trend (a mouse, or a
 * finger drawn across it) shows the APY at that point in a tooltip, and the row's APY follows it until the pointer
 * leaves; a tap still opens the market.
 */
function HotMarketRow({ market, size }: { market: HotMarket; size: RowSize }) {
  const { t } = useTranslation()
  const { compact, price } = useCurrency()
  const [point, setPoint] = useState<SparklinePoint | null>(null)
  const up = (market.changePct ?? 0) >= 0
  const caption = hotMarketCaption(market)
  return (
    <Link
      href={market.href}
      className={cn(size.row, "transition-colors hover:bg-muted/40")}
      data-preview={market.preview ? "true" : undefined}
    >
      <MarketIcon symbols={market.iconSymbols ?? []} size={size} />
      <div className="min-w-0 flex-1 whitespace-nowrap">
        <div className="text-[14px] text-foreground" data-hot-market-name="">
          {market.name}
        </div>
        {caption ? (
          <div className={LIST_CAPTION_CLASS} data-hot-market-caption={caption.kind}>
            {caption.kind === "price" ? price(caption.usd) : t("{amount} deposits").replace("{amount}", compact(caption.usd))}
          </div>
        ) : null}
      </div>
      <HotMarketSparkline series={market.series} up={up} point={point} onPoint={setPoint} />
      <div
        className="w-[52px] shrink-0 whitespace-nowrap text-right font-data text-[14px] text-foreground"
        data-hot-market-apy=""
      >
        {formatApy(point?.value ?? market.apyPct)}
      </div>
    </Link>
  )
}

/**
 * The row's APY trend, live: the pointer's nearest point gets a dot on the line and a tooltip with its APY. A finger
 * drawn sideways across it does the same (`touch-action: pan-y` keeps the page's vertical scroll); lifting it clears.
 */
function HotMarketSparkline({
  series,
  up,
  point,
  onPoint,
}: {
  series: readonly number[] | undefined
  up: boolean
  point: SparklinePoint | null
  onPoint: (point: SparklinePoint | null) => void
}) {
  const { t } = useTranslation()
  const path = sparklinePath(series, SPARK_WIDTH, SPARK_HEIGHT)
  const tone = up ? TONE_UP : TONE_DOWN
  const pointAt = (event: PointerEvent<HTMLSpanElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const ratio = box.width > 0 ? (event.clientX - box.left) / box.width : 1
    onPoint(sparklinePointAt(series, ratio, SPARK_WIDTH, SPARK_HEIGHT))
  }
  const clear = () => onPoint(null)
  return (
    <span
      className="relative shrink-0 touch-pan-y"
      data-hot-market-trend=""
      onPointerDown={pointAt}
      onPointerMove={pointAt}
      onPointerLeave={clear}
      onPointerCancel={clear}
      onPointerUp={(event) => {
        if (event.pointerType !== "mouse") clear()
      }}
    >
      <svg
        aria-hidden
        width={SPARK_WIDTH}
        height={SPARK_HEIGHT}
        viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
        className="block overflow-visible"
      >
        {path ? <path d={path} fill="none" stroke={tone} strokeWidth="1.25" /> : null}
        {path && point ? <circle cx={point.x} cy={point.y} r={2.5} fill={tone} /> : null}
      </svg>
      {path && point ? (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full z-20 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 font-data text-[12px] leading-4 text-popover-foreground shadow-sm"
          style={{ left: point.x }}
          data-hot-market-tooltip=""
        >
          {formatApy(point.value)} {t("APY")}
        </span>
      ) : null}
    </span>
  )
}
