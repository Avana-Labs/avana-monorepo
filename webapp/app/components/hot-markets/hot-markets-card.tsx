"use client"

import Link from "next/link"
import { Component, useId, type ReactNode } from "react"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { HERO_CHART_FILL_OPACITY, HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import { TokenIcon } from "@/app/components/token-icon"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LIST_CAPTION_CLASS, RAIL_TITLE_CLASS } from "@/app/lib/ui/type-scale"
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
/** A list in the page's gray panel: the card's fill and corners, rows edge to edge so their hover fills the width. */
export const PANEL_LIST_CLASS = "overflow-hidden rounded-radius-lg bg-card"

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
  /** The rows sit in the gray panel the page's cards use (Portfolio's rail, Josue 22 Dec); the title stays outside. */
  panel?: boolean
}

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
  panel = false,
  markets,
  loading,
}: HotMarketsCardProps & { markets: readonly HotMarket[]; loading: boolean }) {
  const { t } = useTranslation()
  const size = ROW_SIZES[rowSize]
  const carousel = useOverflowCarousel()
  const empty = !loading && markets.length === 0
  return (
    <section
      className={className}
      aria-labelledby="hot-markets-title"
      aria-busy={loading || undefined}
      data-testid="hot-markets"
    >
      {/* 23 Dec (Josue): on a phone the title takes Loop Featured's arrows and the rows go one at a time, as For you
          does; from md the arrows go and the rows stack as before. */}
      <div className="flex h-10 items-center justify-between gap-2 px-3 max-md:mb-5" data-testid="hot-markets-header">
        <h2 id="hot-markets-title" className={RAIL_TITLE_CLASS}>
          {t("Hot markets")}
        </h2>
        {empty ? null : (
          <div className="md:hidden">
            <CarouselArrowButtons
              canPrev={carousel.canPrev}
              canNext={carousel.canNext}
              onPrev={() => carousel.scrollByCard(-1)}
              onNext={() => carousel.scrollByCard(1)}
              prevLabel={t("Previous card")}
              nextLabel={t("Next card")}
            />
          </div>
        )}
      </div>
      <div className={cn(panel && PANEL_LIST_CLASS)} data-testid="hot-markets-panel">
        <div ref={carousel.scrollerRef} className={SCROLLER_CLASS} data-testid="hot-markets-scroller">
          {loading ? (
            <ul className={LIST_CLASS} aria-hidden>
              {Array.from({ length: limit }, (_, index) => (
                <li key={index} className={SLOT_CLASS}>
                  <HotMarketRowSkeleton size={size} trendWidth={TREND_WIDTH} />
                </li>
              ))}
            </ul>
          ) : empty ? (
            <p className="px-3 py-6 text-[13px] text-muted-foreground">{t("No markets to show yet.")}</p>
          ) : (
            <ul className={LIST_CLASS}>
              {markets.map((market) => (
                <li key={`${market.product}:${market.id}`} className={SLOT_CLASS}>
                  <HotMarketRow market={market} size={size} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * Phones: one row fills the panel and a swipe (or an arrow) moves one row, stopping on each; the panel's edge hides the
 * next. From md the scroller does nothing and the rows stack, split by hairlines, as before (For you's strip).
 */
const SCROLLER_CLASS =
  "max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden"
const LIST_CLASS = "flex gap-3 md:block md:divide-y md:divide-border"
const SLOT_CLASS = "w-full shrink-0 snap-start snap-always"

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

/** The rate each kind of market ranks by, as its own page names it: the rows mix four kinds of rate. */
const HOT_MARKET_RATE_LABELS: Readonly<Record<HotMarketProduct, string>> = {
  loop: "Net APY",
  borrow: "Fee APY",
  umbrella: "Reward APY",
  lend: "Deposit APY",
}

/**
 * One market: its icon, its name (the pair or token alone) over a muted caption (P34b: a Lend or Umbrella token's
 * price, a pool's or Loop's deposits), its trend, then its APY in brand cyan over the change across the trend (green up,
 * red down). Two lines at most. The name is short by design (`HotMarket.name`), so it fits the rail and a phone with no
 * ellipsis. The whole row opens the market.
 */
function HotMarketRow({ market, size }: { market: HotMarket; size: RowSize }) {
  const { t } = useTranslation()
  const { compact, price } = useCurrency()
  const change = market.changePct
  const up = (change ?? 0) >= 0
  const caption = hotMarketCaption(market)
  const premium = riskPremiumLabel(market.premiumPct)
  const figure =
    caption?.kind === "price"
      ? price(caption.usd)
      : caption?.kind === "deposits"
        ? market.product === "borrow"
          ? `${t("Pledged")} ${compact(caption.usd)}`
          : t("{amount} deposits").replace("{amount}", compact(caption.usd))
        : null
  return (
    <Link
      href={market.href}
      className={cn(size.row, "transition-colors hover:bg-hover")}
    >
      <MarketIcon symbols={market.iconSymbols ?? []} size={size} />
      {/* A long caption ("Récompense de staking") narrows the trend first (run 7, French at 1280); only once the trend
          is gone does it end on an ellipsis, so the APY beside it always shows whole (T10: German "34,8…" was cut at
          the card's edge when the words could never shrink). */}
      <div className="min-w-0 flex-auto overflow-hidden whitespace-nowrap">
        <div className="truncate text-[14px] text-foreground" data-hot-market-name="">
          {market.name}
        </div>
        {/* What the rate is (a Loop's net APY, a pool's fee APR, Umbrella's reward APR, Earn's deposit APY), then the
            market's figure under its own name: a pool's TVL is what is pledged in it (R5#17, R3#9). */}
        {/* An Earn row's base APY carries the green "+X%" borrowers' risk premiums add, beside its label as For you's
            cards show it: one line, so the row keeps its height. */}
        <div className={cn("truncate", LIST_CAPTION_CLASS)} data-hot-market-caption={caption?.kind ?? "rate"}>
          {t(HOT_MARKET_RATE_LABELS[market.product])}
          {premium ? (
            <span className="ml-1.5 tabular-nums text-success" data-testid="risk-premium-label">
              {premium}
            </span>
          ) : null}
          {figure ? ` · ${figure}` : null}
        </div>
      </div>
      <span className="flex min-w-0 shrink-[1000] justify-end overflow-hidden" data-hot-market-trend-box="">
        <HotMarketTrend series={market.series} up={up} width={TREND_WIDTH} />
      </span>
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
