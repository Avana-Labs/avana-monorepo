import { withLendFixture, withPoolFixture } from "@/app/lib/market-fixtures"
import { earnApyFigures, earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { normalizeBorrowTokenSymbol } from "@/app/lib/borrow-market-rows"
import { compactPairLabel, hasDepeggedToken, pairName, type HotMarketCandidate } from "./hot-markets-model"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"

/** A Borrow pool's tokens as its list, page and search name them (`formatBorrowPairLabel`: native ETH as WETH, R2#18). */
const borrowPairSymbol = (symbol: string) => formatTokenDisplaySymbol(normalizeBorrowTokenSymbol(symbol))

/**
 * Each market kind as a hot-market candidate, from the two places the app holds markets: the product sessions (the
 * Sandbox, whose sessions are seeded on every page) and services/convex's public rows (a chain network, where a list
 * page loads only its own product's sessions). A candidate is named by its pair or token alone (P17).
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
  /** The part of a Lend row's `supplyApyPct` that borrowers' risk premiums pay (the Earn row's green "+X%"). */
  riskPremiumApyPct?: number
  rewardsApyPct?: number
  suppliedUsd: number
  tvlUsd: number
  chainId?: number
  borrowedUsd?: number
  availableUsd?: number
  utilizationPct?: number
  borrowAprPct?: number
  reserveFactorPct?: number
}

/**
 * Lend and Borrow pool candidates from the public market rows, valued as the sessions value the same rows
 * (`lendMarketFromSnapshot`, `selectBorrowMarketSummaries`): a Lend market's supply APY over its deposits (the figure
 * the Earn list shows; its rewards are not added), a pool's fee APY over its TVL. Every listed row is live, as the sessions read it.
 */
export function snapshotCandidates(rows: readonly MarketSnapshotRowLike[], priceFor: PriceFor): HotMarketCandidate[] {
  return rows.flatMap((stored): HotMarketCandidate[] => {
    if (stored.scope === "lend") {
      const row = withLendFixture({
        ...stored,
        borrowedUsd: stored.borrowedUsd ?? 0,
        availableUsd: stored.availableUsd ?? stored.suppliedUsd,
        utilizationPct: stored.utilizationPct ?? 0,
      })
      const symbol = row.symbol?.trim() || row.slug.toUpperCase()
      const rate = earnApyFigures(finite(row.supplyApyPct) ?? 0, finite(row.riskPremiumApyPct))
      return [
        {
          id: row.slug,
          product: "lend",
          name: formatTokenDisplaySymbol(symbol),
          // The Earn row's headline: the base Deposit APY, the premium's green "+X%" not in it (`earnApyFigures`).
          apyPct: rate.baseApyPct,
          premiumPct: rate.premiumApyPct,
          tvlUsd: row.suppliedUsd,
          priceUsd: finite(priceFor(symbol)),
          active: true,
          depegged: hasDepeggedToken([symbol], priceFor),
          iconSymbols: [symbol],
          href: `/earn/assets/${row.slug}`,
          ...(row.fixture ? { fixture: true } : {}),
        },
      ]
    }
    if (stored.scope === "pool") {
      const row = withPoolFixture(stored)
      const symbols = (row.visuals ?? []).map((visual) => visual.symbol)
      return [
        {
          id: row.slug,
          product: "borrow",
          name:
            symbols.length >= 2
              ? pairName(symbols.map(borrowPairSymbol))
              : compactPairLabel(row.name?.trim() || row.symbol || row.slug),
          apyPct: aprToApyPct(finite(row.supplyApyPct) ?? 0),
          tvlUsd: row.tvlUsd,
          active: true,
          depegged: hasDepeggedToken(symbols, priceFor),
          iconSymbols: symbols.slice(0, 2),
          href: `/borrow/collateral/${row.slug}`,
          ...(row.fixture ? { fixture: true } : {}),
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
  supplyApy: number
  riskPremiumApy?: number
  totalSuppliedUsd?: number
  totalSupplied: number
  assetPriceUsd: number
  status: string
}

export function lendSessionCandidate(slug: string, market: LendMarketLike, priceFor: PriceFor): HotMarketCandidate {
  const rate = earnMarketApyFigures(market)
  return {
    id: slug,
    product: "lend",
    name: formatTokenDisplaySymbol(market.asset.symbol),
    // The Earn list's headline, the base Deposit APY (`earnApyFigures`): with the rewards added, frxUSD read 3.51%
    // here and 2.51% on Earn.
    apyPct: rate.baseApyPct,
    premiumPct: rate.premiumApyPct,
    tvlUsd: market.totalSuppliedUsd ?? market.totalSupplied * (market.assetPriceUsd || 0),
    // The Lend page's price: the session's asset price, else the canonical one.
    priceUsd: market.assetPriceUsd > 0 ? market.assetPriceUsd : finite(priceFor(market.asset.symbol)),
    active: market.status === "active",
    depegged: hasDepeggedToken([market.asset.symbol], priceFor),
    iconSymbols: [market.asset.symbol],
    href: `/earn/assets/${slug}`,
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
  const symbols = pool.constituents.map((entry) => entry.symbol)
  return {
    id: pool.id,
    product: "borrow",
    name: symbols.length >= 2 ? pairName(symbols.map(borrowPairSymbol)) : compactPairLabel(pool.name),
    apyPct: pool.aprMax,
    tvlUsd: pool.tvlUsd,
    active: true,
    depegged: hasDepeggedToken(symbols, priceFor),
    series: pool.trendValues,
    iconSymbols: symbols.slice(0, 2),
    href: `/borrow/collateral/${pool.id}`,
  }
}

/** A Loop market, named by its pair ("WETH/USDC"), at its net APY at the quoted leverage. */
export function loopCandidate(market: LoopMarket, priceFor: PriceFor): HotMarketCandidate {
  return {
    id: market.id,
    product: "loop",
    name: compactPairLabel(market.pairLabel),
    apyPct: market.netApyAtMax * 100,
    tvlUsd: market.tvlUsd,
    active: market.status === "active",
    depegged: hasDepeggedToken([market.token0.symbol, market.token1.symbol, market.debt.symbol], priceFor),
    iconSymbols: [market.token0.symbol, market.token1.symbol],
    href: loopMarketHref(market),
    ...(market.fixture ? { fixture: true } : {}),
  }
}

/** An Umbrella stake market, named by its staked token ("GHO"), at its reward APR. */
export function umbrellaCandidate(
  market: { id: string; symbol: string; apyPct: number; tvlUsd: number; active: boolean },
  priceFor: PriceFor,
): HotMarketCandidate {
  return {
    id: market.id,
    product: "umbrella",
    name: formatTokenDisplaySymbol(market.symbol),
    apyPct: market.apyPct,
    tvlUsd: market.tvlUsd,
    priceUsd: finite(priceFor(market.symbol)),
    active: market.active,
    depegged: hasDepeggedToken([market.symbol], priceFor),
    iconSymbols: [market.symbol],
    href: "/umbrella",
  }
}
