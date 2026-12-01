import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { resolveLoopMarketDisplayMaxLeverage } from "./leverage-limits"
import type { LoopRateHistory } from "@/convex/lib/loop"
import { LOOP_CATEGORIES } from "./categories"
import type {
  LoopFeaturedMarket,
  LoopHeroMetrics,
  LoopMarket,
  LoopMarketRow,
  LoopNetApySeries,
  LoopPageData,
} from "./types"

export const LOOP_PAGE_SIZE = 12

const pct = (fraction: number) => `${(fraction * 100).toFixed(2)}%`

function compactUsd(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "$0"
  if (value >= 1e9) return `$${(value / 1e9).toFixed(1)}B`
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`
  return `$${value.toFixed(0)}`
}

/** The pool token that stands for the pledged NFT in icons: the one the loop does not borrow. */
export function loopCollateralIconSymbol(market: Pick<LoopMarket, "token0" | "token1" | "debt">) {
  return market.token0.address.toLowerCase() === market.debt.address.toLowerCase()
    ? market.token1.symbol
    : market.token0.symbol
}

export function loopMarketHref(market: Pick<LoopMarket, "id">) {
  return `/loop/markets/${market.id}`
}

export function loopMarketToRow(market: LoopMarket): LoopMarketRow {
  const maxLeverage = resolveLoopMarketDisplayMaxLeverage(market.maxLeverage)
  return {
    href: loopMarketHref(market),
    category: market.category ?? null,
    protocol: market.pairLabel,
    protocolIconSymbol: loopCollateralIconSymbol(market),
    token0Symbol: market.token0.symbol,
    token1Symbol: market.token1.symbol,
    fee: market.feeMode,
    asset: market.debt.symbol,
    borrowApy: pct(market.debt.borrowApy),
    swapFeeApr: pct(market.swapFeeApr),
    assetName: formatTokenDisplaySymbol(market.debt.symbol),
    kind: "Loop",
    apy: pct(market.netApyAtMax),
    apyLabel: "Net APY at max leverage",
    partnerRewards: `${maxLeverage.toFixed(2)}x`,
    ...(market.availableLiquidityUsd != null ? { points: compactUsd(market.availableLiquidityUsd) } : {}),
    collateralFactor: market.collateralFactor,
    ...(market.liquidationThreshold != null ? { liquidationThreshold: market.liquidationThreshold } : {}),
    ...(market.utilizationPct != null ? { capacityFilledPct: market.utilizationPct } : {}),
    ...(market.hubId ? { hub: market.hubId } : {}),
    ...(market.hubLabel ? { hubLabel: market.hubLabel } : {}),
    chainId: market.chainId,
  }
}

export const LOOP_FEATURED_MAX = 6

/** The Featured carousel's markets: the active market with the best Net APY of each category, then the rest by it. */
export function selectLoopFeatured(markets: readonly LoopMarket[], max = LOOP_FEATURED_MAX): LoopMarket[] {
  const ranked = markets.filter((market) => market.status === "active").sort((a, b) => b.netApyAtMax - a.netApyAtMax)
  const leaders = LOOP_CATEGORIES.flatMap(({ id }) => ranked.find((market) => market.category === id) ?? [])
  return [...leaders, ...ranked.filter((market) => !leaders.includes(market))].slice(0, max)
}

/** The band a market's row quotes (its leverage and swap-fee APR); the first band when none matches. */
export function loopQuoteBand(market: Pick<LoopMarket, "bands" | "maxLeverage" | "swapFeeApr">) {
  return (
    market.bands.find((band) => band.maxLeverage === market.maxLeverage && band.swapFeeApr === market.swapFeeApr) ??
    market.bands[0]
  )
}

/** Key of a market's rate history: its quoted band's slug and its debt reserve. */
export const loopRateHistoryKey = (slug: string, reserveId: string) => `${slug}|${reserveId}`

const SEED_DAYS = 7
const DAY_SECONDS = 86_400

/**
 * A market's Net APY series (percent): each stored rate point combined with `loopNetApy` at the market's max
 * leverage, then the current value at `now`. With fewer than two points the current value is held flat over the last
 * 7 days and the series is marked seeded, so real points replace it as they arrive.
 */
export function loopNetApySeries(
  market: Pick<LoopMarket, "maxLeverage" | "netApyAtMax">,
  history: LoopRateHistory["points"] | undefined,
  now: number,
): LoopNetApySeries {
  const current = market.netApyAtMax * 100
  const points = (history ?? [])
    .filter((point) => point.t < now)
    .map((point) => ({
      t: point.t,
      value: loopNetApy(point.swapFeeAprPct / 100, point.borrowAprPct / 100, market.maxLeverage) * 100,
    }))
  points.push({ t: now, value: current })
  if (points.length >= 2) {
    return { values: points.map((point) => point.value), timestamps: points.map((point) => point.t), seeded: false }
  }
  const timestamps = Array.from({ length: SEED_DAYS + 1 }, (_, index) => now - (SEED_DAYS - index) * DAY_SECONDS)
  return { values: timestamps.map(() => current), timestamps, seeded: true }
}

/** The Featured cards, with each market's Net APY series from `rates` (keyed by `loopRateHistoryKey`). */
export function buildLoopFeatured(
  markets: readonly LoopMarket[],
  rates: ReadonlyMap<string, LoopRateHistory["points"]> = new Map(),
  now = Math.floor(Date.now() / 1000),
): LoopFeaturedMarket[] {
  return selectLoopFeatured(markets).map((market) => {
    const band = loopQuoteBand(market)
    return {
      marketId: market.id,
      href: loopMarketHref(market),
      category: market.category ?? null,
      pairLabel: market.pairLabel,
      token0Symbol: market.token0.symbol,
      token1Symbol: market.token1.symbol,
      debtSymbol: market.debt.symbol,
      netApyPct: market.netApyAtMax * 100,
      series: loopNetApySeries(market, band ? rates.get(loopRateHistoryKey(band.slug, market.debt.reserveId)) : [], now),
    }
  })
}

export function buildLoopHeroMetrics(markets: readonly LoopMarket[]): LoopHeroMetrics {
  const count = markets.length
  if (count === 0) return { totalLiquidityUsd: 0, marketCount: 0, averageMaxApy: 0, averageMaxLeverage: 0 }
  return {
    totalLiquidityUsd: markets.reduce((sum, market) => sum + (market.tvlUsd > 0 ? market.tvlUsd : 0), 0),
    marketCount: count,
    averageMaxApy: markets.reduce((sum, market) => sum + market.netApyAtMax, 0) / count,
    averageMaxLeverage:
      markets.reduce((sum, market) => sum + resolveLoopMarketDisplayMaxLeverage(market.maxLeverage), 0) / count,
  }
}

export function buildLoopPageData(
  markets: readonly LoopMarket[],
  rates?: ReadonlyMap<string, LoopRateHistory["points"]>,
  now?: number,
): LoopPageData {
  return {
    markets,
    heroMetrics: buildLoopHeroMetrics(markets),
    rows: markets.map(loopMarketToRow),
    featured: buildLoopFeatured(markets, rates, now),
    pageSize: LOOP_PAGE_SIZE,
  }
}

export const EMPTY_LOOP_PAGE: LoopPageData = buildLoopPageData([])

/**
 * Recurring net APY on equity at a leverage: swap fees on the whole NFT minus borrow interest on the debt, over the
 * equity. Donations are one-off and never part of it.
 */
export function loopNetApy(swapFeeApr: number, borrowApr: number, leverage: number) {
  if (!Number.isFinite(leverage) || leverage < 1) return swapFeeApr
  return swapFeeApr * leverage - borrowApr * (leverage - 1)
}
