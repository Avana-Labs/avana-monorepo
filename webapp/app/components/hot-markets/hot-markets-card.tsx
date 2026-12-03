"use client"

import Link from "next/link"
import { Component, type ReactNode } from "react"
import { TokenIcon } from "@/app/components/token-icon"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { HOT_MARKET_LIMIT, sparklinePath, type HotMarket, type HotMarketProduct } from "./hot-markets-model"
import { useHotMarkets } from "./use-hot-markets"

const SPARK_WIDTH = 56
const SPARK_HEIGHT = 22
const TONE_UP = "#58d89a"
const TONE_DOWN = "#f0444c"

/** One row's fixed height, loaded or not, so the card never changes height when its markets arrive. */
const ROW_CLASS = "flex h-16 items-center gap-3 px-5"

type HotMarketsCardProps = {
  products?: readonly HotMarketProduct[]
  limit?: number
  className?: string
}

/**
 * Hot markets, on Portfolio 2's rail: the top active markets by APY, each with its icon and trend. By default it ranks
 * every product (Loop, Borrow pools, Umbrella and Lend; each product's best first) and lists the top six. `products`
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
  markets,
  loading,
}: HotMarketsCardProps & { markets: readonly HotMarket[]; loading: boolean }) {
  const { t } = useTranslation()
  return (
    <section
      className={cn("border border-border bg-background", className)}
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
              <HotMarketRowSkeleton />
            </li>
          ))}
        </ul>
      ) : markets.length === 0 ? (
        <p className="px-5 py-6 text-[13px] text-muted-foreground">{t("No markets to show yet.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {markets.map((market) => (
            <li key={`${market.product}:${market.id}`}>
              <HotMarketRow market={market} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** One row's placeholder while the markets load: the icon, the name, the trend, the APY. */
function HotMarketRowSkeleton() {
  return (
    <div className={ROW_CLASS}>
      <Skeleton className="size-8 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-3.5 w-20 rounded-xs" />
      </div>
      <Skeleton className="h-[22px] w-14 rounded-xs" />
      <Skeleton className="h-3.5 w-11 rounded-xs" />
    </div>
  )
}

/** The market's token, or its pair overlapped, with the icons the market lists and Activity use. */
function MarketIcon({ symbols }: { symbols: readonly string[] }) {
  const [first, second] = symbols
  if (!first) return <span className="size-8 shrink-0 rounded-full bg-muted" aria-hidden />
  if (!second) return <TokenIcon symbol={first} size="md" className="shrink-0" />
  return (
    <span className="relative inline-flex h-8 w-12 shrink-0 items-center" aria-hidden>
      <TokenIcon symbol={first} size="md" className="absolute left-0 top-0 z-10" />
      <TokenIcon symbol={second} size="md" className="absolute left-4 top-0" />
    </span>
  )
}

/**
 * One market on one line: its icon, its name (the pair or token alone), its trend, then its APY. The trend's tone
 * says up or down. The name is short by design (`HotMarket.name`), so it fits the rail and a phone with no ellipsis.
 */
function HotMarketRow({ market }: { market: HotMarket }) {
  const up = (market.changePct ?? 0) >= 0
  const path = sparklinePath(market.series, SPARK_WIDTH, SPARK_HEIGHT)
  return (
    <Link
      href={market.href}
      className={cn(ROW_CLASS, "transition-colors hover:bg-muted/40")}
      data-preview={market.preview ? "true" : undefined}
    >
      <MarketIcon symbols={market.iconSymbols ?? []} />
      <div className="min-w-0 flex-1 whitespace-nowrap text-[14px] text-foreground" data-hot-market-name="">
        {market.name}
      </div>
      <svg
        aria-hidden
        width={SPARK_WIDTH}
        height={SPARK_HEIGHT}
        viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
        className="shrink-0"
      >
        {path ? <path d={path} fill="none" stroke={up ? TONE_UP : TONE_DOWN} strokeWidth="1.25" /> : null}
      </svg>
      <div className="w-[52px] shrink-0 whitespace-nowrap text-right font-data text-[14px] text-foreground">
        {formatApy(market.apyPct)}
      </div>
    </Link>
  )
}
