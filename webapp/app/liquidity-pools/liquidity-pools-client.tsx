"use client"

import { useMemo, useState } from "react"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { TokenIcon } from "@/app/components/token-icon"
import { NetworkBadge } from "@/app/components/network-badge"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { SortHeaderButton } from "@/app/components/market-table-primitives"
import { TabsBar } from "@/app/borrow/components/tabs-bar"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatLtvPct, type BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import {
  EMPTY_MARKET_FILTERS,
  borrowPoolFilterItem,
  borrowSpokeOptions,
  buildAssetOptions,
  matchesMarketFilters,
  type MarketFilterState,
} from "@/app/lib/markets/filters"
import { MarketFiltersEmptyState } from "@/app/lib/ui/market-filters"
import { TABLE_HEADER_CELL, TABLE_ROW_HOVER_BG } from "@/app/lib/ui/table-row-hover"

function Pair({ market }: { market: BorrowPoolRow }) {
  return (
    <span className="flex -space-x-2">
      {market.visuals.map((visual, index) => (
        <TokenIcon key={index} symbol={visual.symbol} size="table" />
      ))}
    </span>
  )
}

/** Public pool discovery in the sandbox's featured-card, filter and market-table layout. */
export function LiquidityPoolsClient({ markets }: { markets: readonly BorrowPoolRow[] }) {
  const { t } = useTranslation()
  const currency = useCurrency()
  const [filters, setFilters] = useState<MarketFilterState>(EMPTY_MARKET_FILTERS)
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<"name" | "liquidity" | "apr">("liquidity")
  const [limit, setLimit] = useState(16)
  const carousel = useOverflowCarousel({ dragToScroll: true })
  const facets = useMemo(() => markets.map(borrowPoolFilterItem), [markets])
  const options = useMemo(() => borrowSpokeOptions(markets), [markets])
  const assets = useMemo(() => buildAssetOptions(markets.flatMap((market) => market.visuals)), [markets])
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return markets
      .filter(
        (market) =>
          matchesMarketFilters(borrowPoolFilterItem(market), filters) &&
          (!query || `${market.name} ${market.venue} ${market.feeTier}`.toLowerCase().includes(query)),
      )
      .sort((a, b) =>
        sort === "name" ? a.name.localeCompare(b.name) : sort === "apr" ? b.aprMin - a.aprMin : b.tvlUsd - a.tvlUsd,
      )
  }, [markets, filters, search, sort])
  const groups = useMemo(() => {
    const result = new Map<string, BorrowPoolRow[]>()
    for (const market of filtered.slice(0, limit))
      result.set(market.venue, [...(result.get(market.venue) ?? []), market])
    return [...result]
  }, [filtered, limit])
  const top = [...markets].sort((a, b) => b.tvlUsd - a.tvlUsd).slice(0, 6)
  const total = markets.reduce((sum, market) => sum + market.tvlUsd, 0)
  const apr = (market: BorrowPoolRow) => (Number.isFinite(market.aprMin) ? `${market.aprMin.toFixed(2)}%` : "–")
  const clear = () => {
    setFilters(EMPTY_MARKET_FILTERS)
    setSearch("")
    setLimit(16)
  }

  return (
    <main className="container mx-auto px-4 py-8">
      <h1 className="sr-only">{t("Liquidity Pools")}</h1>
      <div className="mx-auto max-w-[1152px]">
        <section className="mb-4 flex items-start justify-between gap-4 pb-4">
          <div className="space-y-1.5">
            <p className="text-[13px] text-muted-foreground">{t("LP collateral")}</p>
            <p className="flex items-center gap-2 font-data text-[18px] tabular-nums">
              {currency.compact(total)} <NetworkBadge />
            </p>
          </div>
          <div className="flex gap-6 text-right md:gap-8">
            {[
              ["Listed markets", markets.length],
              ["Integrations", new Set(markets.map((market) => market.venue)).size],
            ].map(([label, value]) => (
              <div key={label} className="space-y-1.5">
                <p className="text-[13px] text-muted-foreground">{t(String(label))}</p>
                <p className="font-data text-[18px]">{value}</p>
              </div>
            ))}
          </div>
        </section>
        <section aria-label={t("Featured liquidity pools")}>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-[18px]">{t("Trending")}</h2>
            <CarouselArrowButtons
              canPrev={carousel.canPrev}
              canNext={carousel.canNext}
              onPrev={() => carousel.scrollByCard(-1)}
              onNext={() => carousel.scrollByCard(1)}
              prevLabel={t("Previous featured")}
              nextLabel={t("Next featured")}
            />
          </div>
          <div
            ref={carousel.scrollerRef}
            className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {top.map((market) => (
              <MarketDetailLink
                key={market.id}
                href={borrowMarketDetailPath(market.id)}
                data-carousel-card
                className="min-h-36 min-w-[260px] flex-1 rounded-radius-lg bg-card p-5 transition-colors hover:bg-muted/60"
              >
                <Pair market={market} />
                <p className="mt-3 text-[15px] font-medium">{market.name}</p>
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {market.venue} · {market.feeTier}
                </p>
                <p className="mt-2 text-[13px] text-brand">
                  {apr(market)} {t("Pool APR")}
                </p>
              </MarketDetailLink>
            ))}
          </div>
        </section>
        <TabsBar
          items={facets}
          marketOptions={options}
          filters={filters}
          onFiltersChange={(value) => {
            setFilters(value)
            setLimit(16)
          }}
          assetOptions={assets}
          search={search}
          onSearchChange={(value) => {
            setSearch(value)
            setLimit(16)
          }}
        />
        {!filtered.length ? (
          <MarketFiltersEmptyState
            message={t(markets.length ? "No markets match your filters." : "No liquidity pools are listed yet.")}
            onClear={markets.length ? clear : undefined}
          />
        ) : null}
        <div className="space-y-12 pt-3">
          {groups.map(([venue, rows]) => (
            <section key={venue} aria-label={venue}>
              <h2 className="mb-5 text-[22px] tracking-[-0.03em]">{venue}</h2>
              <div className="hidden md:block">
                <table className="w-full table-fixed border-separate border-spacing-0 text-[14px]">
                  <thead>
                    <tr className="bg-muted/70">
                      <th className={`${TABLE_HEADER_CELL} w-[40%] px-5 text-left`}>
                        <SortHeaderButton label={t("Pool")} active={sort === "name"} onClick={() => setSort("name")} />
                      </th>
                      <th className={`${TABLE_HEADER_CELL} w-[20%] text-right`}>
                        <SortHeaderButton
                          label={t("Pool APR")}
                          active={sort === "apr"}
                          onClick={() => setSort("apr")}
                        />
                      </th>
                      <th className={`${TABLE_HEADER_CELL} w-[25%] text-right`}>
                        <SortHeaderButton
                          label={t("LP collateral")}
                          active={sort === "liquidity"}
                          onClick={() => setSort("liquidity")}
                        />
                      </th>
                      <th className={`${TABLE_HEADER_CELL} pr-5 text-right`}>{t("Max LTV")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((market) => (
                      <tr key={market.id} className={`group ${TABLE_ROW_HOVER_BG}`}>
                        <td className="px-5 py-5">
                          <MarketDetailLink
                            href={borrowMarketDetailPath(market.id)}
                            className="flex items-center gap-3"
                          >
                            <Pair market={market} />
                            <span className="min-w-0">
                              <span className="block truncate text-[15px]">{market.name}</span>
                              <span className="block text-[13px] text-muted-foreground">{market.feeTier}</span>
                            </span>
                          </MarketDetailLink>
                        </td>
                        <td className="text-right tabular-nums">{apr(market)}</td>
                        <td className="text-right tabular-nums">{currency.compact(market.tvlUsd)}</td>
                        <td className="pr-5 text-right tabular-nums">{formatLtvPct(market.ltv)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid gap-3 md:hidden">
                {rows.map((market) => (
                  <MarketDetailLink
                    key={market.id}
                    href={borrowMarketDetailPath(market.id)}
                    className="rounded-radius-lg bg-card p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <Pair market={market} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{market.name}</span>
                        <span className="text-[13px] text-muted-foreground">{market.feeTier}</span>
                      </span>
                      <span className="text-[14px]">{apr(market)}</span>
                    </div>
                    <div className="mt-4 flex justify-between text-[13px] text-muted-foreground">
                      <span>
                        {t("LP collateral")} <span className="text-foreground">{currency.compact(market.tvlUsd)}</span>
                      </span>
                      <span>
                        {formatLtvPct(market.ltv)} {t("Max LTV")}
                      </span>
                    </div>
                  </MarketDetailLink>
                ))}
              </div>
            </section>
          ))}
        </div>
        {limit < filtered.length ? (
          <button
            type="button"
            className="mx-auto mt-8 block rounded-full border border-border px-6 py-2"
            onClick={() => setLimit((value) => value + 16)}
          >
            {t("Show more")}
          </button>
        ) : null}
      </div>
    </main>
  )
}
