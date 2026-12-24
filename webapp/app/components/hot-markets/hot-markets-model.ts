/**
 * Hot markets: the top active markets by APY across Loop, Borrow pools, Umbrella and Lend, computed in the webapp (no
 * curation). One ranking serves every surface; a caller can narrow it to some products or change the count.
 */

export type HotMarketProduct = "lend" | "borrow" | "loop" | "umbrella"

/** Every product the card ranks by default, in the approved mockup's (v4) order of kinds. */
export const HOT_MARKET_PRODUCTS: readonly HotMarketProduct[] = ["loop", "borrow", "umbrella", "lend"]

export type HotMarketCandidate = {
  id: string
  product: HotMarketProduct
  /**
   * The row's one line: the pair ("WETH/USDC", a Loop or a Borrow pool) or the token ("USDC", a Lend market or an
   * Umbrella stake). Short enough for a 340px rail or a 375px phone without an ellipsis, so no venue or kind joins it.
   */
  name: string
  /** Current APY (fee APR for a Borrow pool, reward APR for Umbrella), percent. */
  apyPct: number
  /** Lend: the green "+X%" borrowers' risk premiums add on top of `apyPct`, the base Deposit APY (percentage points). */
  premiumPct?: number
  tvlUsd: number
  /**
   * The token's price in USD (Lend, Umbrella), as the market pages read it: the session's asset price, else the app's
   * canonical price. Pools and Loops have none: their caption is their deposits (`hotMarketCaption`).
   */
  priceUsd?: number
  /** False for a market that is paused, frozen or not yet live. */
  active: boolean
  /** True when a token of the market trades off its peg. */
  depegged?: boolean
  /** The market's APY history, oldest first, percent. */
  series?: readonly number[]
  /** The token (Lend, Umbrella) or pair (Borrow pool, Loop) the row's icon shows, as the market lists show it. */
  iconSymbols?: readonly string[]
  href: string
  /** Its rate is a test network's stand-in (lib/market-fixtures): no trend is stored, and it skips the TVL floor. */
  fixture?: boolean
}

export type HotMarket = HotMarketCandidate & {
  /** Latest APY minus the first point of its series, percent points; null without a series. */
  changePct: number | null
}

/** A pair's short name, "WETH/USDC": its first two symbols with no spaces round the slash. */
export function pairName(symbols: readonly string[]): string {
  return symbols
    .slice(0, 2)
    .map((symbol) => symbol.trim())
    .join("/")
}

/** A pair label as a row's name: "WETH / USDC" becomes "WETH/USDC". */
export function compactPairLabel(label: string): string {
  return label.trim().replace(/\s*\/\s*/g, "/")
}

/** Markets below this TVL are too thin for their APY to mean much. */
export const HOT_MARKET_MIN_TVL_USD = 50_000
/** Rows on Portfolio's rail (P34b): four, one per kind when every kind has a market. */
export const HOT_MARKET_LIMIT = 4

const byApy = (left: HotMarketCandidate, right: HotMarketCandidate) =>
  right.apyPct - left.apyPct || right.tvlUsd - left.tvlUsd

/**
 * The top `limit` markets of `products` by APY. A market qualifies when it is active, its tokens hold their peg, its
 * TVL reaches the floor and its APY is known and not negative; a market earning nothing yet (a new testnet pool with no
 * fees) ranks after every one that earns. When more than one product is ranked, each product's best market takes a
 * place first, so every kind shows (v4: Loops, pools, Umbrella and Lend side by side); the rest go by APY. Listed by
 * APY, highest first.
 */
export function rankHotMarkets(
  candidates: readonly HotMarketCandidate[],
  options: { products?: readonly HotMarketProduct[]; limit?: number; minTvlUsd?: number } = {},
): HotMarket[] {
  const { products = HOT_MARKET_PRODUCTS, limit = HOT_MARKET_LIMIT, minTvlUsd = HOT_MARKET_MIN_TVL_USD } = options
  const wanted = new Set(products)
  // One row per token ("GHO" and "USDC" showed twice on Sepolia, a Lend market beside an Umbrella stake): the sort runs
  // first, so the token's best APY is the one kept. A pair stays per product, since a Loop and a Borrow pool on the same
  // pair are different markets, and every kind keeps its place.
  const seen = new Set<string>()
  const eligible = candidates
    .filter((market) => {
      if (!wanted.has(market.product)) return false
      if (!market.active || market.depegged) return false
      if (!Number.isFinite(market.apyPct) || market.apyPct < 0) return false
      return market.fixture === true || market.tvlUsd >= minTvlUsd
    })
    .sort(byApy)
    .filter((market) => {
      const name = market.name.trim().toUpperCase()
      const key = name.includes("/") ? `${market.product}:${name}` : `token:${name}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

  const picked = new Set<HotMarketCandidate>()
  if (wanted.size > 1) {
    for (const product of wanted) {
      const best = eligible.find((market) => market.product === product)
      if (best && picked.size < limit) picked.add(best)
    }
  }
  for (const market of eligible) {
    if (picked.size >= limit) break
    picked.add(market)
  }
  return [...picked].sort(byApy).map((market) => ({ ...market, changePct: seriesChange(market.series) }))
}

function seriesChange(series: readonly number[] | undefined): number | null {
  const points = (series ?? []).filter(Number.isFinite)
  if (points.length < 2) return null
  return points[points.length - 1] - points[0]
}

/**
 * A sparkline path through the series in a `width` × `height` box; a steady series is a level line across the middle,
 * fewer than two points none.
 */
export function sparklinePath(series: readonly number[] | undefined, width: number, height: number, pad = 2): string {
  const points = (series ?? []).filter(Number.isFinite)
  if (points.length < 2) return ""
  const min = Math.min(...points)
  const max = Math.max(...points)
  if (max === min) return `M0.00,${(height / 2).toFixed(2)}L${width.toFixed(2)},${(height / 2).toFixed(2)}`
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

/** Umbrella stake TVL in USD from the chain's units: staked asset units at an 8-decimal USD price. */
export function umbrellaStakeUsd(staked: bigint, decimals: number, priceUsd8: bigint): number {
  if (staked <= 0n || priceUsd8 <= 0n) return 0
  return (Number(staked) / 10 ** decimals) * (Number(priceUsd8) / 1e8)
}

/** The muted line under a row's name (P34b): the token's price, or the market's deposits where a price means nothing. */
export type HotMarketCaption =
  | { kind: "price" | "deposits"; usd: number }
  | { kind: "stake" }
  | { kind: "product"; product: "loop" | "borrow" }

/**
 * A Lend market shows its token's price; an Umbrella stake says its rate is the staking reward, so "GHO 9.59%" never
 * reads as GHO's market rate (B3); a Borrow pool or a Loop (a pair, no one price) and a token without a price show their
 * deposits (TVL). None when neither is known.
 */
export function hotMarketCaption(
  market: Pick<HotMarketCandidate, "product" | "priceUsd" | "tvlUsd">,
): HotMarketCaption | null {
  if (market.product === "umbrella") return { kind: "stake" }
  const tokenMarket = market.product === "lend"
  if (tokenMarket && market.priceUsd !== undefined && Number.isFinite(market.priceUsd) && market.priceUsd > 0) {
    return { kind: "price", usd: market.priceUsd }
  }
  if (Number.isFinite(market.tvlUsd) && market.tvlUsd > 0) return { kind: "deposits", usd: market.tvlUsd }
  // No deposits yet: a Loop and a Borrow pool of one pair still read apart (two bare "USDT/WETH" rows, Sepolia run S5).
  if (market.product === "loop" || market.product === "borrow") return { kind: "product", product: market.product }
  return null
}

/** One point of a sparkline under the pointer: its index, value and place in the `width` × `height` box. */
export type SparklinePoint = { index: number; value: number; x: number; y: number }

/**
 * The series point nearest `ratio` (0 at the left edge, 1 at the right) of a sparkline drawn by `sparklinePath` in the
 * same box, so the hover dot sits on the line. Null under two points.
 */
export function sparklinePointAt(
  series: readonly number[] | undefined,
  ratio: number,
  width: number,
  height: number,
  pad = 2,
): SparklinePoint | null {
  const points = (series ?? []).filter(Number.isFinite)
  if (points.length < 2) return null
  const clamped = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 1))
  const index = Math.round(clamped * (points.length - 1))
  const value = points[index] ?? points[points.length - 1] ?? 0
  const min = Math.min(...points)
  const max = Math.max(...points)
  const y = max === min ? height / 2 : pad + (1 - (value - min) / (max - min)) * (height - pad * 2)
  return { index, value, x: (index * width) / (points.length - 1), y }
}
