"use client"

import Link from "next/link"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HOT_MARKET_LIMIT, sparklinePath, type HotMarket, type HotMarketProduct } from "./hot-markets-model"
import { useHotMarkets } from "./use-hot-markets"

const SPARK_WIDTH = 64
const SPARK_HEIGHT = 22
const TONE_UP = "#58d89a"
const TONE_DOWN = "#f0444c"

/**
 * Hot markets: the top active markets by APY, each with its trend. By default it ranks every product (Loop, Borrow
 * pools, Umbrella and Lend; each product's best first) and lists the top six, as on Portfolio 2: `<HotMarketsCard />`.
 * `products` narrows the ranking (`products={["lend"]}`), `limit` changes the count. Square corners, no shadow.
 */
export function HotMarketsCard({
  products,
  limit,
  className,
}: {
  products?: readonly HotMarketProduct[]
  limit?: number
  className?: string
}) {
  const { t } = useTranslation()
  const markets = useHotMarkets(products, limit)
  return (
    <section className={cn("border border-border bg-background", className)} aria-labelledby="hot-markets-title">
      <div className="flex items-baseline gap-2 border-b border-border px-5 py-4">
        {/* The current Portfolio's section heading size, as the Activity card beside it. */}
        <h2
          id="hot-markets-title"
          className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]"
        >
          {t("Hot markets")}
        </h2>
        <span className="text-[12px] text-muted-foreground">
          {t("Top {count} by APY").replace("{count}", String(markets.length || (limit ?? HOT_MARKET_LIMIT)))}
        </span>
      </div>
      {markets.length === 0 ? (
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

function HotMarketRow({ market }: { market: HotMarket }) {
  const up = (market.changePct ?? 0) >= 0
  const path = sparklinePath(market.series, SPARK_WIDTH, SPARK_HEIGHT)
  return (
    <Link href={market.href} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/40">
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
