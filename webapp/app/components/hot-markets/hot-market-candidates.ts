import { LOOP_CATEGORIES } from "@/app/lib/loop-system/categories"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { hasDepeggedToken, type HotMarketCandidate } from "./hot-markets-model"

/**
 * Each market kind as a hot-market candidate, from the two places the app holds markets: the product sessions (the
 * Sandbox, whose sessions are seeded on every page) and services/convex's public rows (a chain network, where a list
 * page loads only its own product's sessions).
 */

type PriceFor = (symbol: string) => number | undefined

const finite = (value: number | undefined) => (value !== undefined && Number.isFinite(value) ? value : undefined)

/** A row of `markets.listMarketSnapshots`: the Lend ("lend") and Borrow pool ("pool") fields ranked here. */
export type MarketSnapshotRowLike = {
  scope: string
  slug: string
  name?: string
  symbol?: string
  hubLabel?: string
  venueLabel?: string
  spokeName?: string
  visuals?: ReadonlyArray<{ symbol: string }>
  supplyApyPct: number
  rewardsApyPct?: number
  suppliedUsd: number
  tvlUsd: number
}

/**
 * Lend and Borrow pool candidates from the public market rows, valued as the sessions value the same rows
 * (`lendMarketFromSnapshot`, `selectBorrowMarketSummaries`): a Lend market's supply plus rewards APY over its deposits,
 * a pool's fee APY over its TVL. Every listed row is live, as the sessions read it.
 */
export function snapshotCandidates(rows: readonly MarketSnapshotRowLike[], priceFor: PriceFor): HotMarketCandidate[] {
  return rows.flatMap((row): HotMarketCandidate[] => {
    if (row.scope === "lend") {
      const symbol = row.symbol?.trim() || row.slug.toUpperCase()
      return [
        {
          id: row.slug,
          product: "lend",
          name: `${symbol} Lend`,
          subtitle: row.hubLabel ?? "",
          apyPct: (finite(row.supplyApyPct) ?? 0) + (finite(row.rewardsApyPct) ?? 0),
          tvlUsd: row.suppliedUsd,
          active: true,
          depegged: hasDepeggedToken([symbol], priceFor),
          iconSymbols: [symbol],
          href: `/lend/markets/${row.slug}`,
        },
      ]
    }
    if (row.scope === "pool") {
      const symbols = (row.visuals ?? []).map((visual) => visual.symbol)
      const pair = symbols.length >= 2 ? `${symbols[0]} / ${symbols[1]}` : (row.symbol ?? row.slug)
      return [
        {
          id: row.slug,
          product: "borrow",
          name: `${row.name?.trim() || pair} pool`,
          subtitle: row.spokeName?.trim() || row.venueLabel || "",
          apyPct: finite(row.supplyApyPct) ?? 0,
          tvlUsd: row.tvlUsd,
          active: true,
          depegged: hasDepeggedToken(symbols, priceFor),
          iconSymbols: symbols.slice(0, 2),
          href: `/borrow/markets/${row.slug}`,
        },
      ]
    }
    return []
  })
}

/** The Lend session's market (`LendMarket`), the fields ranked here. */
export type LendMarketLike = {
  asset: { symbol: string }
  hubLabel?: string
  totalApy: number
  totalSuppliedUsd?: number
  totalSupplied: number
  assetPriceUsd: number
  status: string
}

export function lendSessionCandidate(slug: string, market: LendMarketLike, priceFor: PriceFor): HotMarketCandidate {
  return {
    id: slug,
    product: "lend",
    name: `${market.asset.symbol} Lend`,
    subtitle: market.hubLabel ?? "",
    apyPct: market.totalApy * 100,
    tvlUsd: market.totalSuppliedUsd ?? market.totalSupplied * (market.assetPriceUsd || 0),
    active: market.status === "active",
    depegged: hasDepeggedToken([market.asset.symbol], priceFor),
    iconSymbols: [market.asset.symbol],
    href: `/lend/markets/${slug}`,
  }
}

/** The Borrow session's pool row (`BorrowPoolRow`), the fields ranked here. */
export type PoolSummaryLike = {
  id: string
  name: string
  venue: string
  spokeName?: string
  spokeLabel?: string
  aprMax: number
  tvlUsd: number
  constituents: ReadonlyArray<{ symbol: string }>
  trendValues?: readonly number[]
}

export function poolSessionCandidate(pool: PoolSummaryLike, priceFor: PriceFor): HotMarketCandidate {
  return {
    id: pool.id,
    product: "borrow",
    name: `${pool.name} pool`,
    subtitle: pool.spokeName ?? pool.spokeLabel ?? pool.venue,
    apyPct: pool.aprMax,
    tvlUsd: pool.tvlUsd,
    active: true,
    depegged: hasDepeggedToken(
      pool.constituents.map((entry) => entry.symbol),
      priceFor,
    ),
    series: pool.trendValues,
    iconSymbols: pool.constituents.slice(0, 2).map((entry) => entry.symbol),
    href: `/borrow/markets/${pool.id}`,
  }
}

function loopTitle(category: string | null | undefined) {
  const title = LOOP_CATEGORIES.find((entry) => entry.id === category)?.title
  return title ? title.replace(/s$/, "") : "Loop"
}

/** A Loop market ("Blue-chip Loop", "WETH/USDC · GHO") at its net APY at the quoted leverage. */
export function loopCandidate(market: LoopMarket, priceFor: PriceFor): HotMarketCandidate {
  return {
    id: market.id,
    product: "loop",
    name: loopTitle(market.category),
    subtitle: `${market.pairLabel.replace(/\s*\/\s*/g, "/")} · ${market.debt.symbol}`,
    apyPct: market.netApyAtMax * 100,
    tvlUsd: market.tvlUsd,
    active: market.status === "active",
    depegged: hasDepeggedToken([market.token0.symbol, market.token1.symbol, market.debt.symbol], priceFor),
    iconSymbols: [market.token0.symbol, market.token1.symbol],
    href: loopMarketHref(market),
  }
}

/** An Umbrella stake market ("Umbrella", "Stake GHO") at its reward APR. */
export function umbrellaCandidate(
  market: { id: string; symbol: string; apyPct: number; tvlUsd: number; active: boolean },
  subtitle: string,
  priceFor: PriceFor,
): HotMarketCandidate {
  return {
    id: market.id,
    product: "umbrella",
    name: "Umbrella",
    subtitle,
    apyPct: market.apyPct,
    tvlUsd: market.tvlUsd,
    active: market.active,
    depegged: hasDepeggedToken([market.symbol], priceFor),
    iconSymbols: [market.symbol],
    href: "/umbrella",
  }
}
