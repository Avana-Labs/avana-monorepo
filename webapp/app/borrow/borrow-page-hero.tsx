"use client"

import { useMemo } from "react"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import type { BorrowCatalogData } from "@/app/lib/data/providers/borrow"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { formatBorrowPairLabel, formatLtvPct } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { borrowPoolFilterItem } from "@/app/lib/markets/filters"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { MOBILE_EDGE_RAIL_CLASS } from "@/app/lib/ui/horizontal-rail"
import { cn } from "@/lib/utils"
import { HeroMarketCard } from "./borrow-hero-market-card"
import { BorrowHeroLiveMetrics } from "./borrow-hero-live-metrics"
import { shownBelow, shownFrom, useWindowTier } from "@/app/lib/ui/use-window-tier"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"

type ExplorePool = BorrowCatalogData["poolCatalog"][number]

/** The Trending cards a phone shows before its rail is moved: one whole and the start of the next (296px cards). */
const RAIL_CARDS_ON_SCREEN = 2

const averageApr = (pool: ExplorePool) => (pool.aprMin + pool.aprMax) / 2

type HeroCardLabels = {
  /** The fee APR's full name, the figure's tooltip ("Fee APR (24h)"). */
  feeAprTitle: string
  /** "LTV" and "APY": the card's short names for the Max LTV and the fee APY. */
  maxLtv: string
  feeApr: string
}

function buildHeroCards(
  pageData: BorrowCatalogData,
  labels: HeroCardLabels,
  chains: readonly string[] = [],
) {
  // Draw each card's two markets from the FULL pool catalog (re-sorted per ranking)
  // rather than the pre-sliced 3-item explore lists. Extra cards are filled from
  // leftover pools so the desktop carousel has enough unique markets to scroll.
  // One chain picked in the markets filter keeps only that chain's pools (a Solana card under "Base" read as a bug);
  // All Chains, or several, keep the whole catalog.
  const onlyChain = chains.length === 1 ? chains[0] : null
  const catalog = onlyChain
    ? pageData.poolCatalog.filter((pool) => borrowPoolFilterItem(pool).chains.includes(onlyChain))
    : pageData.poolCatalog
  const byTvl = [...catalog].sort((a, b) => b.tvlUsd - a.tvlUsd)

  const used = new Set<string>()
  const take = (pool: ExplorePool | null | undefined): ExplorePool | null => {
    if (!pool || used.has(pool.name)) return null
    used.add(pool.name)
    return pool
  }
  const norm = (s: string) => s.toUpperCase()
  // Resolve a curated pick by its two token symbols, preferring the named venue but
  // falling back to any spoke so it still resolves if the pool lives on a different one.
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
      // One line under the pair (C9): the LTV, then the pool's own trading-fee APR, short; its tooltip names it in
      // full, "Fee APR (24h)", the name and window the table and detail page use.
      value: `${formatLtvPct(pool.ltv)} ${labels.maxLtv}`,
      delta: `${formatApy(averageApr(pool))} ${labels.feeApr}`,
      deltaTitle: labels.feeAprTitle,
      deltaClassName: "text-foreground",
    }))

  // Hand-curated Explore carousel: these exact markets, in this order, two per card.
  // Each entry is [preferred venue spoke, tokenA, tokenB]; findPool falls back to any
  // spoke. Card 5 auto-fills from the highest-TVL pools not already featured.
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
  // Memoize so the hero cards keep a stable identity across re-renders; rebuilding
  // them every render churned the scroller's children and reflowed it (a flicker)
  // whenever live data swapped in or any parent re-rendered.
  const { t } = useTranslation()
  const feeAprTitle = t("Fee APY")
  // "90% LTV · 4.27% APY" on every size: the card is a liquidity pool, so "Fee" and "Max" go; the
  // figure's tooltip keeps its full name, "Fee APY".
  const maxLtv = t("LTV")
  const feeApr = t("APY")
  const heroCards = useMemo(
    () => buildHeroCards(pageData, { feeAprTitle, maxLtv, feeApr }, chains),
    [chains, feeAprTitle, maxLtv, feeApr, pageData],
  )
  const { scrollerRef, canPrev, canNext, scrollByCard } = useOverflowCarousel({ dragToScroll: true })
  // Only the cards this window shows are drawn (all of them in the server's HTML, where CSS picks): a phone's rail
  // holds every card, two fit the row from 768 and three from 1024.
  const tier = useWindowTier()
  const rail = shownBelow(tier, "md")
  const fitting = tier === null || rail ? heroCards.length : shownFrom(tier, "lg") ? 3 : 2
  // A phone's first frame after a click draws the cards on screen; the rest of the rail follows it.
  const railCards = useFirstScreenCount(heroCards.length, RAIL_CARDS_ON_SCREEN)
  const shownCards = tier !== null && rail ? Math.min(fitting, railCards) : fitting
  // Kept while the rail's arrows change, so the cards are not drawn again.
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
          {/* From 768 up the cards fit the row whole: no arrows, no sideways scroll (R5#5; T11, 23 Dec: at 768 the rail
              scrolled with arrows and cut "4.18% Fee A…"). */}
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
              enough for "90% LTV · 25.10% APY" (a fixed 296px card cut the 4th card and the fee APY, R5#5). */}
          <div className="flex min-w-max gap-3 md:grid md:min-w-0 md:grid-cols-2 lg:grid-cols-3">
            {cards}
          </div>
        </div>
      </div>
    </section>
  )
}
