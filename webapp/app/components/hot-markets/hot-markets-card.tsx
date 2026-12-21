"use client"

import Link from "next/link"
import { Component, useId, type ReactNode } from "react"
import { HERO_CHART_FILL_OPACITY, HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import { PANEL_SURFACE_CLASS, PANEL_TILE_CLASS, PANEL_TILE_HOVER_CLASS } from "@/app/components/card-surface-tokens"
import { TokenIcon } from "@/app/components/token-icon"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LIST_CAPTION_CLASS, RAIL_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { HOT_MARKET_LIMIT, hotMarketCaption, sparklinePath, type HotMarket, type HotMarketProduct } from "./hot-markets-model"
import { useHotMarkets } from "./use-hot-markets"

/** The trend: a small copy of the detail pages' chart, its line over the soft fill (HeroAreaChart's look). */
const TREND_WIDTH = 64
const TREND_HEIGHT = 28

/**
 * The rows' sizes: each row's fixed height, loaded or not, so the section never changes height when its markets arrive,
 * its icon and a pair's two icons, the second one `pairOffset` in. "large" steps each up one (P31, Portfolio's rail
 * beside its chart): 72px rows and 36px icons, a pair's icons overlapping by the same 16px.
 */
const ROW_SIZES = {
  default: { row: "flex h-16 items-center gap-3 px-3", icon: "size-8", pair: "h-8 w-12", pairOffset: "left-4" },
  large: { row: "flex h-[72px] items-center gap-3 px-3", icon: "size-9", pair: "h-9 w-14", pairOffset: "left-5" },
} as const

type RowSize = { readonly row: string; readonly icon: string; readonly pair: string; readonly pairOffset: string }

type HotMarketsCardProps = {
  products?: readonly HotMarketProduct[]
  limit?: number
  className?: string
  /** The rows' size (ROW_SIZES); the default keeps 64px rows with 32px icons. */
  rowSize?: keyof typeof ROW_SIZES
  /**
   * "flat" (the default, V27): a title over rows split by hairlines. "panel" (Portfolio's rail, 21 Dec): the section in
   * its own gray panel, its title inside, each row a white rounded tile.
   */
  surface?: "flat" | "panel"
}

/**
 * A tile row: 64px, rounded, on the tile fill; the rows' gap shows the panel between them. The panel's inset takes 28px
 * of the rail, so a tile's gaps and trend are a notch tighter and a pair's deposits still fit beside its trend.
 */
const TILE_ROW_CLASS = cn("h-16 gap-2.5 rounded-[10px] px-2.5", PANEL_TILE_CLASS)
const TILE_TREND_WIDTH = 48

/**
 * Hot markets, on Portfolio 2's rail: the top active markets by APY, each with its icon, its trend and its APY. By
 * default it ranks every product (Loop, Borrow pools, Umbrella and Lend; each product's best first) and lists the top
 * four (P34b). `products` narrows the ranking (`products={["lend"]}`), `limit` changes the count. A flat section (V27): its
 * title, then rows split by hairlines, with no card around it. A failing read leaves it empty, never the page broken.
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
  surface = "flat",
  markets,
  loading,
}: HotMarketsCardProps & { markets: readonly HotMarket[]; loading: boolean }) {
  const { t } = useTranslation()
  const panel = surface === "panel"
  const size = panel ? { ...ROW_SIZES[rowSize], row: cn(ROW_SIZES[rowSize].row, TILE_ROW_CLASS) } : ROW_SIZES[rowSize]
  const listClass = panel ? "space-y-1.5" : "divide-y divide-border"
  return (
    <section
      className={cn(panel && PANEL_SURFACE_CLASS, className)}
      aria-labelledby="hot-markets-title"
      aria-busy={loading || undefined}
      data-testid="hot-markets"
      data-surface={surface}
    >
      <div className={cn("flex items-center gap-2", panel ? "mb-2 h-7 px-1" : "h-10 px-3")}>
        <h2 id="hot-markets-title" className={RAIL_TITLE_CLASS}>
          {t("Hot markets")}
        </h2>
        {/* Preview (M34): one label for the section while a row shows its preview, so each row keeps to two lines. */}
        {!loading && markets.some((market) => market.preview) ? (
          <span className={cn(STAT_LABEL_CLASS, "whitespace-nowrap")} data-preview-label="">
            {t("Preview")}
          </span>
        ) : null}
      </div>
      {loading ? (
        <ul className={listClass} aria-hidden>
          {Array.from({ length: limit }, (_, index) => (
            <li key={index}>
              <HotMarketRowSkeleton size={size} trendWidth={panel ? TILE_TREND_WIDTH : TREND_WIDTH} />
            </li>
          ))}
        </ul>
      ) : markets.length === 0 ? (
        <p className="px-3 py-6 text-[13px] text-muted-foreground">{t("No markets to show yet.")}</p>
      ) : (
        <ul className={listClass}>
          {markets.map((market) => (
            <li key={`${market.product}:${market.id}`}>
              <HotMarketRow market={market} size={size} tile={panel} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** One row's placeholder while the markets load: the icon, the name over its caption, the trend, the APY over its change. */
function HotMarketRowSkeleton({ size, trendWidth }: { size: RowSize; trendWidth: number }) {
  return (
    <div className={size.row}>
      <Skeleton className={cn("shrink-0 rounded-full", size.icon)} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-20 rounded-xs" />
        <Skeleton className="h-3 w-14 rounded-xs" />
      </div>
      <Skeleton className="h-7 shrink-0 rounded-xs" style={{ width: trendWidth }} />
      <div className="flex w-16 shrink-0 flex-col items-end space-y-1.5">
        <Skeleton className="h-3.5 w-11 rounded-xs" />
        <Skeleton className="h-3 w-9 rounded-xs" />
      </div>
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
 * price, a pool's or Loop's deposits), its trend, then its APY in brand cyan over the change across the trend (green up,
 * red down). Two lines at most. The name is short by design (`HotMarket.name`), so it fits the rail and a phone with no
 * ellipsis. The whole row opens the market.
 */
function HotMarketRow({ market, size, tile }: { market: HotMarket; size: RowSize; tile: boolean }) {
  const { t } = useTranslation()
  const { compact, price } = useCurrency()
  const change = market.changePct
  const up = (change ?? 0) >= 0
  const caption = hotMarketCaption(market)
  return (
    <Link
      href={market.href}
      className={cn(size.row, "transition-colors hover:bg-hover", tile && PANEL_TILE_HOVER_CLASS)}
      data-preview={market.preview ? "true" : undefined}
    >
      <MarketIcon symbols={market.iconSymbols ?? []} size={size} />
      <div className="min-w-0 flex-1 whitespace-nowrap">
        <div className="text-[14px] text-foreground" data-hot-market-name="">
          {market.name}
        </div>
        {caption ? (
          <div className={LIST_CAPTION_CLASS} data-hot-market-caption={caption.kind}>
            {caption.kind === "stake"
              ? t("Staking reward")
              : caption.kind === "product"
                ? caption.product === "loop"
                  ? t("Loop")
                  : t("Borrow")
                : caption.kind === "price"
                  ? price(caption.usd)
                  : t("{amount} deposits").replace("{amount}", compact(caption.usd))}
          </div>
        ) : null}
      </div>
      <HotMarketTrend series={market.series} up={up} width={tile ? TILE_TREND_WIDTH : TREND_WIDTH} />
      <div className="w-16 shrink-0 whitespace-nowrap text-right font-data">
        <div className="text-[14px] leading-5 text-brand" data-hot-market-apy="">
          {formatApy(market.apyPct)}
        </div>
        {/* A change that rounds to 0.00% says nothing: the row shows its APY alone. */}
        {change != null && Math.abs(change) >= 0.005 ? (
          <div className={cn("text-[12px] leading-4", up ? "text-success" : "text-danger")} data-hot-market-change="">
            {up ? "\u25B2" : "\u25BC"} {formatApy(Math.abs(change))}
          </div>
        ) : null}
      </div>
    </Link>
  )
}

/**
 * The row's APY trend: the detail pages' chart in small (its line, in the trend's tone, over the soft fill fading
 * downward), with no axes and nothing to point at. The account panel's wallet card draws its net value with it (UX30),
 * at its own size.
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
      <path d={line} fill="none" stroke={tone.stroke} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
