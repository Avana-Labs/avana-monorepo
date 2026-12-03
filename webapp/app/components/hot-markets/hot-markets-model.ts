/**
 * Hot markets: the top active markets by APY across Lend, Borrow pools and Loop, computed in the webapp (no
 * curation). One ranking serves every surface; a product page passes its own product to list only its markets.
 */

export type HotMarketProduct = "lend" | "borrow" | "loop"

export type HotMarketCandidate = {
  id: string
  product: HotMarketProduct
  /** "Blue-chip Loop", "WETH/USDC pool", "USDC Lend". */
  name: string
  /** Venue, pair or chain under the name. */
  subtitle: string
  /** Current APY (or fee APR for a Borrow pool), percent. */
  apyPct: number
  tvlUsd: number
  /** False for a market that is paused, frozen or not yet live. */
  active: boolean
  /** True when a token of the market trades off its peg. */
  depegged?: boolean
  /** The market's APY history, oldest first, percent. */
  series?: readonly number[]
  href: string
}

export type HotMarket = HotMarketCandidate & {
  /** Latest APY minus the first point of its series, percent points; null without a series. */
  changePct: number | null
}

/** Markets below this TVL are too thin for their APY to mean much. */
export const HOT_MARKET_MIN_TVL_USD = 50_000
export const HOT_MARKET_LIMIT = 6

export function rankHotMarkets(
  candidates: readonly HotMarketCandidate[],
  options: { product?: HotMarketProduct; limit?: number; minTvlUsd?: number } = {},
): HotMarket[] {
  const { product, limit = HOT_MARKET_LIMIT, minTvlUsd = HOT_MARKET_MIN_TVL_USD } = options
  const seen = new Set<string>()
  return candidates
    .filter((market) => {
      if (product && market.product !== product) return false
      if (!market.active || market.depegged) return false
      if (!Number.isFinite(market.apyPct) || market.apyPct <= 0) return false
      if (!(market.tvlUsd >= minTvlUsd)) return false
      const key = `${market.product}:${market.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((left, right) => right.apyPct - left.apyPct || right.tvlUsd - left.tvlUsd)
    .slice(0, limit)
    .map((market) => ({ ...market, changePct: seriesChange(market.series) }))
}

function seriesChange(series: readonly number[] | undefined): number | null {
  const points = (series ?? []).filter(Number.isFinite)
  if (points.length < 2) return null
  return points[points.length - 1] - points[0]
}

/** A sparkline path through the series in a `width` × `height` box; empty for fewer than two distinct points. */
export function sparklinePath(series: readonly number[] | undefined, width: number, height: number, pad = 2): string {
  const points = (series ?? []).filter(Number.isFinite)
  if (points.length < 2) return ""
  const min = Math.min(...points)
  const max = Math.max(...points)
  if (max === min) return ""
  const step = width / (points.length - 1)
  const inner = height - pad * 2
  return points
    .map((value, index) => {
      const x = index * step
      const y = pad + (1 - (value - min) / (max - min)) * inner
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`
    })
    .join("")
}

/** A USD stablecoin trading further than this from $1 is off its peg. */
export const DEPEG_TOLERANCE = 0.02
const USD_STABLE = /^(USDC|USDT|DAI|GHO|USDS|FRAX|LUSD|PYUSD|USDE|CRVUSD|USDBC|USDC\.E)$/i

/** True when any USD stablecoin among `symbols` has a live price more than the tolerance away from $1. */
export function hasDepeggedToken(
  symbols: readonly string[],
  priceFor: (symbol: string) => number | undefined,
  tolerance = DEPEG_TOLERANCE,
): boolean {
  return symbols.some((symbol) => {
    if (!USD_STABLE.test(symbol.trim())) return false
    const price = priceFor(symbol)
    return price !== undefined && Number.isFinite(price) && price > 0 && Math.abs(price - 1) > tolerance
  })
}
