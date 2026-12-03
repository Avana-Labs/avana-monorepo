"use client"

import Link from "next/link"
import { Component, type ReactNode } from "react"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HOT_MARKET_LIMIT, sparklinePath, type HotMarket, type HotMarketProduct } from "./hot-markets-model"
import {
  HOT_MARKETS_HEADER_CLASS,
  HOT_MARKETS_ROW_CLASS,
  HotMarketsRowSkeleton,
  hotMarketsCellClass,
  hotMarketsListClass,
} from "./hot-markets-skeleton"
import { useHotMarkets } from "./use-hot-markets"

const SPARK_WIDTH = 64
const SPARK_HEIGHT = 22
const TONE_UP = "#58d89a"
const TONE_DOWN = "#f0444c"

export type HotMarketsLayout = "rail" | "grid"

type HotMarketsCardProps = {
  products?: readonly HotMarketProduct[]
  limit?: number
  /** "rail": one column (Portfolio 2's right rail). "grid": the rows side by side, for a list page's full width. */
  layout?: HotMarketsLayout
  className?: string
}

/**
 * Hot markets: the top active markets by APY, each with its trend. By default it ranks every product (Loop, Borrow
 * pools, Umbrella and Lend; each product's best first) and lists the top six: `<HotMarketsCard />` on Portfolio 2's
 * rail, `<HotMarketsCard layout="grid" />` across a list page. `products` narrows the ranking (`products={["lend"]}`),
 * `limit` changes the count. Square corners, no shadow. A failing read leaves the card empty, never the page broken.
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
  layout = "rail",
  className,
  markets,
  loading,
}: HotMarketsCardProps & { markets: readonly HotMarket[]; loading: boolean }) {
  const { t } = useTranslation()
  // The grid's 1px lines between cells are the card's border colour showing through a 1px gap.
  const listClass = hotMarketsListClass(layout)
  const cellClass = hotMarketsCellClass(layout)
  return (
    <section
      className={cn("border border-border bg-background", className)}
      aria-labelledby="hot-markets-title"
      aria-busy={loading || undefined}
      data-testid="hot-markets"
    >
      <div className={HOT_MARKETS_HEADER_CLASS}>
        <div className="flex min-w-0 items-baseline gap-2">
          {/* The current Portfolio's section heading size, as the Activity card beside it. */}
          <h2
            id="hot-markets-title"
            className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]"
          >
            {t("Hot markets")}
          </h2>
          <span className="truncate text-[12px] text-muted-foreground">
            {t("Top {count} by APY").replace("{count}", String(loading ? limit : markets.length || limit))}
          </span>
        </div>
      </div>
      {loading ? (
        <ul className={listClass} aria-hidden>
          {Array.from({ length: limit }, (_, index) => (
            <li key={index} className={cellClass}>
              <HotMarketsRowSkeleton />
            </li>
          ))}
        </ul>
      ) : markets.length === 0 ? (
        <p className="px-5 py-6 text-[13px] text-muted-foreground">{t("No markets to show yet.")}</p>
      ) : (
        <ul className={listClass}>
          {markets.map((market) => (
            <li key={`${market.product}:${market.id}`} className={cellClass}>
              <HotMarketRow market={market} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function HotMarketRow({ market }: { market: HotMarket }) {
  const up = (market.changePct ?? 0) >= 0
  const path = sparklinePath(market.series, SPARK_WIDTH, SPARK_HEIGHT)
  return (
    <Link href={market.href} className={cn(HOT_MARKETS_ROW_CLASS, "transition-colors hover:bg-muted/40")}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] text-foreground">{market.name}</div>
        <div className="truncate text-[12px] text-muted-foreground">{market.subtitle}</div>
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
      <div className="w-[64px] shrink-0 text-right">
        <div className="font-data text-[14px] text-foreground">{formatApy(market.apyPct)}</div>
        {market.changePct != null ? (
          <div className={cn("font-data text-[12px]", up ? "text-success" : "text-danger")}>
            {up ? "+" : "−"}
            {Math.abs(market.changePct).toFixed(2)}
          </div>
        ) : null}
      </div>
    </Link>
  )
}
