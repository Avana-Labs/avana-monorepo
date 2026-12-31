"use client"

import { useMemo } from "react"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import type { BorrowCatalogData } from "@/app/lib/data/providers/borrow"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { formatBorrowPairLabel, formatPoolMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { borrowPoolFilterItem } from "@/app/lib/markets/filters"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { MOBILE_EDGE_RAIL_CLASS } from "@/app/lib/ui/horizontal-rail"
import { cn } from "@/lib/utils"
import { HeroMarketCard } from "./borrow-hero-market-card"
import { heroVenueLabel } from "@/app/components/hero-contract-line"
import { BorrowHeroLiveMetrics } from "./borrow-hero-live-metrics"
import { shownBelow, shownFrom, useWindowTier } from "@/app/lib/ui/use-window-tier"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"

type ExplorePool = BorrowCatalogData["poolCatalog"][number]

const RAIL_CARDS_ON_SCREEN = 2

const averageApr = (pool: ExplorePool) => (pool.aprMin + pool.aprMax) / 2

type HeroCardLabels = {
  feeAprTitle: string
  /** "LTV" and "APY": the card's short names for the Max LTV and the fee APY. */
  maxLtv: string
  feeApr: string
}

/** A venue's exchange: its name and Uniswap-style version ("Uniswap v3 Blue-Chip" → "Uniswap v3", "Raydium Concentrated" → "Raydium"). */
function exchangeOf(venue: string): string {
  const [name = "", next] = venue.split(/\s+/)
  return next && /^v\d+$/i.test(next) ? `${name} ${next}` : name
}

function buildHeroCards(
  pageData: BorrowCatalogData,
  labels: HeroCardLabels,
  chains: readonly string[] = [],
) {
  const onlyChain = chains.length === 1 ? chains[0] : null
  const catalog = onlyChain
    ? pageData.poolCatalog.filter((pool) => borrowPoolFilterItem(pool).chains.includes(onlyChain))
    : pageData.poolCatalog
  const byTvl = [...catalog].sort((a, b) => b.tvlUsd - a.tvlUsd)
  // A pair listed at more than one venue (WBTC / USDC on Uniswap v3 and v2) names its venue, so the two cards tell apart:
  // the exchange alone ("Uniswap v3"), the full venue only where the exchange alone would read the same twice.
  const fullVenue = (pool: ExplorePool) => heroVenueLabel(pool.venue.split(" · ")[0], pool.spokeLabel, pool.dexLabel)
  const venuesOfPair = new Map<string, string[]>()
  for (const pool of catalog) {
    const pair = formatBorrowPairLabel(pool)
    venuesOfPair.set(pair, [...(venuesOfPair.get(pair) ?? []), fullVenue(pool) ?? ""])
  }
  const venueOf = (pool: ExplorePool, pair: string) => {
    const venues = venuesOfPair.get(pair) ?? []
    const full = fullVenue(pool)
    if (venues.length < 2 || !full) return undefined
    const short = exchangeOf(full)
    return venues.filter((venue) => exchangeOf(venue) === short).length > 1 ? full : short
  }

  const used = new Set<string>()
  const take = (pool: ExplorePool | null | undefined): ExplorePool | null => {
    if (!pool || used.has(pool.name)) return null
    used.add(pool.name)
    return pool
  }
  const norm = (s: string) => s.toUpperCase()
  const findPool = (spoke: string, a: string, b: string): ExplorePool | null => {
    const matches = (p: ExplorePool) => {
      const syms = p.visuals.map((v) => norm(v.symbol))
      return syms.includes(norm(a)) && syms.includes(norm(b))
    }
    return catalog.find((p) => p.spoke === spoke && matches(p)) ?? catalog.find(matches) ?? null
  }

  const toRows = (pools: ReadonlyArray<ExplorePool>, prefix: string) =>
    pools.map((pool) => ({
      id: `${prefix}-${pool.id}`,
      href: borrowMarketDetailPath(pool.id),
      pool,
      title: formatBorrowPairLabel(pool),
      venue: venueOf(pool, formatBorrowPairLabel(pool)),
      value: `${formatPoolMaxLtvPct(pool)} ${labels.maxLtv}`,
      delta: `${formatApy(averageApr(pool))} ${labels.feeApr}`,
      deltaTitle: labels.feeAprTitle,
      deltaClassName: "text-foreground",
    }))

  const CURATED_CARDS: ReadonlyArray<ReadonlyArray<readonly [string, string, string]>> = [
    [
      ["bal-stable", "GHO", "USDC"],
      ["uni-v3-bluechip", "WBTC", "USDC"],
    ],
    [
      ["aero-concentrated-stocks", "USDC", "GOOGLc"],
      ["uni-v3-bluechip", "WETH", "USDC"],
    ],
    [
      ["raydium-clmm", "SOL", "USDC"],
      ["aero-concentrated-stocks", "USDC", "AAPLc"],
    ],
    [
      ["uni-v3-bluechip", "cbBTC", "WETH"],
      ["uni-v3-stable", "crvUSD", "USDC"],
    ],
  ]

  const featured = CURATED_CARDS.flatMap((pairs) => pairs.map(([spoke, a, b]) => take(findPool(spoke, a, b))))
    .filter((pool): pool is ExplorePool => pool !== null)
  for (const pool of byTvl) {
    if (featured.length === 10) break
    const next = take(pool)
    if (next) featured.push(next)
  }

  const cards = []
  for (let index = 0; index < featured.length; index += 2) {
    const id = `explore-${index / 2}`
    cards.push({ id, rows: toRows(featured.slice(index, index + 2), id) })
  }
  return cards
}

export function BorrowPageHero({ pageData, chains = [] }: { pageData: BorrowCatalogData; chains?: readonly string[] }) {
  const { t } = useTranslation()
  const feeAprTitle = t("Fee APY")
  const maxLtv = t("LTV")
  const feeApr = t("APY")
  const heroCards = useMemo(
    () => buildHeroCards(pageData, { feeAprTitle, maxLtv, feeApr }, chains),
    [chains, feeAprTitle, maxLtv, feeApr, pageData],
  )
  const { scrollerRef, canPrev, canNext, scrollByCard } = useOverflowCarousel({ dragToScroll: true })
  const tier = useWindowTier()
  const rail = shownBelow(tier, "md")
  const fitting = tier === null || rail ? heroCards.length : shownFrom(tier, "lg") ? 3 : 2
  const railCards = useFirstScreenCount(heroCards.length, RAIL_CARDS_ON_SCREEN)
  const shownCards = tier !== null && rail ? Math.min(fitting, railCards) : fitting
  const cards = useMemo(
    () =>
      heroCards.slice(0, shownCards).map((card, index) => (
        <HeroMarketCard
          key={card.id}
          rows={card.rows}
          className={cn(
            "snap-start md:min-w-0 md:max-w-none",
            index > 2 ? "md:hidden" : index === 2 ? "md:max-lg:hidden" : undefined,
          )}
          eagerFirstRow={index === 0}
        />
      )),
    [heroCards, shownCards],
  )

  return (
    <section className="mb-4">
      <BorrowHeroLiveMetrics metrics={pageData.heroMetrics} />

      <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={SECTION_TITLE_CLASS}>{t("Trending")}</h2>
          {/* From 768 up the cards fit the row whole: no arrows, no sideways scroll. */}
          {rail ? (
            <div className="flex items-center gap-2.5 md:hidden">
              <CarouselArrowButtons
                canPrev={canPrev}
                canNext={canNext}
                onPrev={() => scrollByCard(-1)}
                onNext={() => scrollByCard(1)}
                prevLabel={t("Previous explore")}
                nextLabel={t("Next explore")}
              />
            </div>
          ) : null}
        </div>

        <div
          ref={scrollerRef}
          className={cn(
            "overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] snap-x snap-mandatory [&::-webkit-scrollbar]:hidden md:overflow-visible md:snap-none",
            MOBILE_EDGE_RAIL_CLASS,
          )}
        >
          {/* A rail on phones; two whole cards from 768 and three from 1024 (the page is 1,120px wide at most), each wide
              enough for "90% LTV · 25.10% APY" (a fixed 296px card cut the 4th card and the fee APY). */}
          <div className="flex min-w-max gap-3 md:grid md:min-w-0 md:grid-cols-2 lg:grid-cols-3">
            {cards}
          </div>
        </div>
      </div>
    </section>
  )
}
