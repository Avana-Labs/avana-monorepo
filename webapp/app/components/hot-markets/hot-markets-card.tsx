"use client"

import Link from "next/link"
import { Component, type ReactNode } from "react"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { TokenIcon } from "@/app/components/token-icon"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitText } from "@/app/lib/ui/fit-text"
import { LIST_ROW_ICON } from "@/app/lib/ui/list-row"
import { LIST_CAPTION_CLASS, RAIL_TITLE_CLASS, SECTION_COUNT_CLASS } from "@/app/lib/ui/type-scale"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { HOT_MARKET_LIMIT, hotMarketCaption, type HotMarket, type HotMarketProduct } from "./hot-markets-model"
import { HotMarketTrend } from "./hot-market-trend"
import { useHotMarkets } from "./use-hot-markets"

/** The rail's gray panel under lg; from lg its rows sit flat on the page. */
export const PANEL_LIST_CLASS = "max-lg:overflow-hidden max-lg:rounded-radius-lg max-lg:bg-card"

/** One row, in Activity's columns: the icon, the words, the trend and the figures each keep their own column, so the four
    line up down the list and the trend is never pushed out by a long caption. From lg a row is the icon, the name over
    its rate and product, and the action on the right (a little tighter in the 268px rail up to xl). */
const ROW_CLASS =
  "grid h-[62px] grid-cols-[32px_minmax(0,1fr)_92px_58px] items-center gap-3 px-3 lg:h-auto lg:grid-cols-[32px_minmax(0,1fr)_auto] lg:rounded-lg lg:py-2 lg:max-xl:gap-2"

type HotMarketsCardProps = {
  products?: readonly HotMarketProduct[]
  limit?: number
  className?: string
  panel?: boolean
}

/** Hot markets, titled For you on Portfolio's rail: the top active markets by APY, each with its icon, its trend and its APY. `products` narrows the ranking (`products={["lend"]}`), `limit` changes the count. */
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
  panel = false,
  markets,
  loading,
}: HotMarketsCardProps & { markets: readonly HotMarket[]; loading: boolean }) {
  const { t } = useTranslation()
  const carousel = useOverflowCarousel()
  const empty = !loading && markets.length === 0
  return (
    <section
      className={className}
      aria-labelledby="hot-markets-title"
      aria-busy={loading || undefined}
      data-testid="hot-markets"
    >
      {/* On a phone the title takes Loop Featured's arrows and the rows go one at a time;
          from md the arrows go and the rows stack as before. */}
      <div
        className="flex h-10 items-center justify-between gap-2 px-3 max-md:mb-5 lg:mb-2 lg:h-auto lg:pt-1.5"
        data-testid="hot-markets-header"
      >
        <div className="min-w-0">
          <h2 id="hot-markets-title" className={cn(RAIL_TITLE_CLASS, "mb-0")}>
            {t("For you")}
          </h2>
          <p className={cn(SECTION_COUNT_CLASS, "hidden truncate lg:block")}>{t("Picked from your holdings")}</p>
        </div>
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
                  <HotMarketRowSkeleton />
                </li>
              ))}
            </ul>
          ) : empty ? (
            <p className="px-3 py-6 text-[13px] text-muted-foreground">{t("No markets to show yet.")}</p>
          ) : (
            <ul className={LIST_CLASS}>
              {markets.map((market) => (
                <li key={`${market.product}:${market.id}`} className={SLOT_CLASS}>
                  <HotMarketRow market={market} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

const SCROLLER_CLASS =
  "max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden"
const LIST_CLASS = "flex gap-3 md:block md:max-lg:divide-y md:divide-border"
const SLOT_CLASS = "w-full shrink-0 snap-start snap-always"

function HotMarketRowSkeleton() {
  return (
    <div className={ROW_CLASS}>
      <Skeleton className={cn("shrink-0 rounded-full", LIST_ROW_ICON.icon)} />
      <div className="min-w-0 space-y-1.5">
        <Skeleton className="h-3.5 w-20 rounded-xs" />
        <Skeleton className="h-3 w-14 rounded-xs" />
      </div>
      <Skeleton className="h-7 w-full rounded-xs lg:hidden" />
      <div className="flex flex-col items-end space-y-1.5 lg:hidden">
        <Skeleton className="h-3.5 w-11 rounded-xs" />
        <Skeleton className="h-3 w-9 rounded-xs" />
      </div>
      <Skeleton className="hidden h-7 w-16 rounded-lg lg:block" />
    </div>
  )
}

function MarketIcon({ symbols }: { symbols: readonly string[] }) {
  const [first, second] = symbols
  if (!first) return <span className={cn("rounded-full bg-muted", LIST_ROW_ICON.icon)} aria-hidden />
  if (!second) return <TokenIcon symbol={first} size="md" className={LIST_ROW_ICON.icon} />
  return (
    <span className={cn("relative", LIST_ROW_ICON.icon)} aria-hidden>
      <TokenIcon symbol={first} size="sm" className={cn("absolute left-0 top-0", LIST_ROW_ICON.pairIcon)} />
      <TokenIcon symbol={second} size="sm" className={cn("absolute bottom-0 right-0 rounded-full", LIST_ROW_ICON.pairIcon)} />
    </span>
  )
}

const HOT_MARKET_PRODUCT_LABELS: Readonly<Record<HotMarketProduct, string>> = {
  loop: "Leverage",
  borrow: "Borrow",
  umbrella: "Umbrella",
  lend: "Earn",
}

/** What a row's button says from lg: the action its page opens on. */
const HOT_MARKET_ACTION_LABELS: Readonly<Record<HotMarketProduct, string>> = {
  loop: "Leverage",
  borrow: "Borrow",
  umbrella: "Deposit",
  lend: "Deposit",
}

function HotMarketRow({ market }: { market: HotMarket }) {
  const { t } = useTranslation()
  const { compact, price } = useCurrency()
  const change = market.changePct
  const productLabel = t(HOT_MARKET_PRODUCT_LABELS[market.product])
  const up = (change ?? 0) >= 0
  const caption = hotMarketCaption(market)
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
      className={cn(ROW_CLASS, "group transition-colors hover:bg-hover")}
    >
      <MarketIcon symbols={market.iconSymbols ?? []} />
      <div className="min-w-0 whitespace-nowrap">
        <div className="truncate text-[14px] leading-5 text-foreground" data-hot-market-name="">
          {market.name}
        </div>
        {/* What the rate is (a Loop's net APY, a pool's fee APY, Umbrella's reward APY, Earn's deposit APY), then the
            market's figure under its own name: a pool's TVL is what is pledged in it. */}
        <div className={cn("leading-4 lg:hidden", LIST_CAPTION_CLASS)} data-hot-market-caption={caption?.kind ?? "rate"}>
          {figure ? (
            <FitText text={`${productLabel} · ${figure}`} short={productLabel} />
          ) : (
            <span className="block truncate">{productLabel}</span>
          )}
        </div>
        {/* From lg: the rate in the brand's purple on both themes, then the product. */}
        <div className="hidden truncate text-[12px] leading-4 lg:block" data-hot-market-rate="">
          <span className="font-data text-[hsl(var(--brand))]">
            {formatApy(market.apyPct)} {t("APY")}
          </span>
          <span className="text-muted-foreground"> · {productLabel}</span>
        </div>
      </div>
      <div className="min-w-0 lg:hidden">
        <HotMarketTrend series={market.series} up={up} fill />
      </div>
      <div className="whitespace-nowrap text-right font-data lg:hidden">
        <div className="text-[14px] leading-5 text-foreground" data-hot-market-apy="">
          {formatApy(market.apyPct)}
        </div>
        {/* A change that rounds to 0.00% says nothing: the row shows its APY alone. */}
        {change != null && Math.abs(change) >= 0.005 ? (
          <div className={cn("text-[12px] leading-4", up ? "text-success" : "text-danger")} data-hot-market-change="">
            {up ? "\u25B2" : "\u25BC"} {formatApy(Math.abs(change))}
          </div>
        ) : null}
      </div>
      {/* The row is the one link; this only looks like a button. */}
      <span
        className="hidden shrink-0 whitespace-nowrap rounded-radius-control-secondary bg-muted px-2.5 py-1.5 text-[12px] lg:max-xl:px-2 leading-4 text-foreground transition-colors group-hover:bg-muted-foreground/20 lg:inline-flex"
        data-hot-market-action=""
      >
        {t(HOT_MARKET_ACTION_LABELS[market.product])}
      </span>
    </Link>
  )
}
