import { fixedDigits } from "@/app/lib/format"
import { compactUnit } from "@/app/lib/compact-unit"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { maxLeverageAtHealthFactor, resolveLoopMarketDisplayMaxLeverage } from "./leverage-limits"
import type { LoopRateHistory } from "@/convex/lib/loop"
import { LOOP_CATEGORIES, type LoopCategory } from "./categories"
import type {
  LoopFeaturedMarket,
  LoopHeroMetrics,
  LoopMarket,
  LoopMarketRow,
  LoopNetApySeries,
  LoopPageData,
} from "./types"

export const LOOP_PAGE_SIZE = 12

const pct = (fraction: number) => `${fixedDigits((fraction * 100), 2)}%`

function compactUsd(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "$0"
  const unit = compactUnit(value, 1)
  if (unit) return `$${fixedDigits(value / unit.divisor, 1)}${unit.suffix}`
  return `$${fixedDigits(value, 0)}`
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
    // The market's own fee APR, the figure its Borrow pool page shows: one Fee APR everywhere.
    swapFeeApr: pct(market.swapFeeApr),
    assetName: formatTokenDisplaySymbol(market.debt.symbol),
    kind: "Loop",
    // The Featured cards' figure (#28): without swap fees yet it is the borrow cost at the quoted leverage.
    apy: pct(market.netApyAtMax),
    apyLabel: "Net APY",
    // The market's achievable max multiple; the Net APY stays quoted at its own (capped) leverage.
    partnerRewards: `${fixedDigits(maxLeverage, 2)}x`,
    ...(market.availableLiquidityUsd != null ? { points: compactUsd(market.availableLiquidityUsd) } : {}),
    collateralFactor: market.collateralFactor,
    ...(market.liquidationThreshold != null ? { liquidationThreshold: market.liquidationThreshold } : {}),
    ...(market.utilizationPct != null ? { capacityFilledPct: market.utilizationPct } : {}),
    ...(market.hubId ? { hub: market.hubId } : {}),
    ...(market.hubLabel ? { hubLabel: market.hubLabel } : {}),
    chainId: market.chainId,
    ...(market.poolVenue ? { poolVenue: market.poolVenue } : {}),
    ...(market.poolMarketLabel ? { poolMarketLabel: market.poolMarketLabel } : {}),
    ...(market.poolFeeTier ? { poolFeeTier: market.poolFeeTier } : {}),
    tvlUsd: market.tvlUsd,
    poolSlug: market.poolSlug,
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
 * A market's Net APY series (percent): each stored rate point combined with `loopNetApy` at the headline's
 * leverage, averaged per day (stamped at the day's last point) so sampling noise does not read as rate moves,
 * then the current value at `now`. With fewer than two points the current value is held flat over the last
 * 7 days and the series is marked seeded, so real points replace it as they arrive.
 */
export function loopNetApySeries(
  market: Pick<LoopMarket, "maxLeverage" | "netApyAtMax" | "targetLeverage">,
  history: LoopRateHistory["points"] | undefined,
  now: number,
): LoopNetApySeries {
  const current = market.netApyAtMax * 100
  // Stored points carry the chain's time, which can run ahead of this machine's clock (a local chain moved
  // forward by its seeder); the series ends at whichever is later, so no stored point is dropped as "future".
  const history_ = history ?? []
  const lastStored = history_.reduce((latest, point) => Math.max(latest, point.t), 0)
  const end = Math.max(now, lastStored + 1)
  const points: { t: number; value: number }[] = []
  let day: { key: number; t: number; sum: number; count: number } | null = null
  const flush = () => {
    if (day) points.push({ t: day.t, value: day.sum / day.count })
  }
  for (const point of [...history_].sort((a, b) => a.t - b.t)) {
    // At the headline's leverage, and never below the point's own fee APR, as the headline is (`loopHeadline`).
    const fee = point.swapFeeAprPct / 100
    const leverage = market.targetLeverage ?? market.maxLeverage
    const value = Math.max(fee, loopNetApy(fee, point.borrowAprPct / 100, leverage)) * 100
    const key = Math.floor(point.t / DAY_SECONDS)
    if (day && day.key === key) {
      day.t = point.t
      day.sum += value
      day.count += 1
    } else {
      flush()
      day = { key, t: point.t, sum: value, count: 1 }
    }
  }
  flush()
  points.push({ t: end, value: current })
  if (points.length >= 2) {
    return { values: points.map((point) => point.value), timestamps: points.map((point) => point.t), seeded: false }
  }
  const timestamps = Array.from({ length: SEED_DAYS + 1 }, (_, index) => end - (SEED_DAYS - index) * DAY_SECONDS)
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
  // A pool lends several debt tokens, one Loop market each, all over the same pledged NFTs: its TVL counts once.
  const poolTvl = new Map<string, number>()
  for (const market of markets) {
    const key = `${market.chainId}:${market.poolSlug}`
    poolTvl.set(key, Math.max(poolTvl.get(key) ?? 0, market.tvlUsd > 0 ? market.tvlUsd : 0))
  }
  return {
    totalLiquidityUsd: [...poolTvl.values()].reduce((sum, tvl) => sum + tvl, 0),
    marketCount: count,
    averageMaxApy: markets.reduce((sum, market) => sum + market.netApyAtMax, 0) / count,
    averageMaxLeverage:
      markets.reduce(
        (sum, market) => sum + (market.targetLeverage ?? resolveLoopMarketDisplayMaxLeverage(market.maxLeverage)),
        0,
      ) / count,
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

/**
 * The health factor a Loop is quoted at (design record loop-hook.md, worked example): 1.10 for Stable and Smart Loops,
 * whose debt keeps the collateral's price, and 1.20 for Blue-chip Loops, whose collateral moves against the debt.
 */
export const LOOP_TARGET_HEALTH_FACTOR: Record<LoopCategory, number> = { stable: 1.1, smart: 1.1, "blue-chip": 1.2 }

/**
 * What an Avana band earns against its pool's average fee APR (design record loop-hook.md): a Stable or Smart band
 * sits near the price and earns twice the pool's spread-out liquidity; a Blue-chip loop earns the pool's own APR.
 */
export const LOOP_BAND_FEE_MULTIPLIER: Record<LoopCategory, number> = { stable: 2, smart: 2, "blue-chip": 1 }

/**
 * The headline of a Loop market: the leverage at its target health factor (capped by the market's max) and the Net APY
 * there, fee APR × L − borrow APR × (L − 1). The leverage is always the target's (what the loop offers), and so is the
 * Net APY: a loop whose borrow costs more than its fees earn reads negative, never a clamped 0.00% (B17, 8 Dec 2026).
 */
export function loopHeadline(
  swapFeeApr: number,
  borrowApr: number,
  collateralFactor: number,
  category: LoopCategory | null | undefined,
  maxLeverage: number,
): { targetLeverage: number; netApy: number } {
  const healthFactor = LOOP_TARGET_HEALTH_FACTOR[category ?? "blue-chip"]
  const target = Math.min(maxLeverageAtHealthFactor(collateralFactor, healthFactor), Math.max(1, maxLeverage))
  return { targetLeverage: target, netApy: loopNetApy(swapFeeApr, borrowApr, target) }
}

/**
 * No seeded or preview Net APY reads above this (0..1) by leverage: the Sandbox list and a new chain's preview figures.
 * A market whose fee APR alone passes it is quoted at 1x and reads that fee APR.
 */
export const SHOWN_NET_APY_CAP = 0.25

/** How far below the cap a market's own cap may sit (0..1), so capped markets do not all read one figure. */
const SHOWN_NET_APY_CAP_SPREAD = 0.06

/** FNV-1a of a market id: the same figure for the same market on every render, server and client alike. */
export function loopMarketSeed(id: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** A market's own cap (0..1), 19% to 25%. */
export function shownNetApyCap(marketId: string): number {
  return SHOWN_NET_APY_CAP - ((loopMarketSeed(marketId) % 600) / 600) * SHOWN_NET_APY_CAP_SPREAD
}

/**
 * A seeded or preview quote kept within the market's cap (rates 0..1): the leverage is lowered from `targetLeverage`
 * until the Net APY fits. The fee APR is never cut (it is the one its Borrow pool page shows): a fee APR that alone
 * passes the cap is quoted at 1x, where the Net APY is that fee APR. Shown figures only: a real chain figure is never
 * passed through here.
 */
export function loopCappedQuote(
  marketId: string,
  swapFeeApr: number,
  borrowApr: number,
  targetLeverage: number,
): { feeApr: number; leverage: number; netApy: number } {
  const cap = shownNetApyCap(marketId)
  const feeApr = swapFeeApr
  if (feeApr >= cap) return { feeApr, leverage: 1, netApy: feeApr }
  // Net APY = fee × L − borrow × (L − 1) grows with L only while fees beat the borrow cost; there the cap sets L.
  const capLeverage = feeApr > borrowApr ? (cap - borrowApr) / (feeApr - borrowApr) : Number.POSITIVE_INFINITY
  const leverage = Math.max(1, Math.min(targetLeverage, capLeverage))
  return { feeApr, leverage, netApy: loopNetApy(feeApr, borrowApr, leverage) }
}
