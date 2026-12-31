export type HotMarketProduct = "lend" | "borrow" | "loop" | "umbrella"

export const HOT_MARKET_PRODUCTS: readonly HotMarketProduct[] = ["loop", "borrow", "umbrella", "lend"]

export type HotMarketCandidate = {
  id: string
  product: HotMarketProduct
  name: string
  /** Current APY (fee APR for a Borrow pool, reward APR for Umbrella), percent. */
  apyPct: number
  tvlUsd: number
  priceUsd?: number
  active: boolean
  depegged?: boolean
  /** The market's APY history, oldest first, percent. */
  series?: readonly number[]
  iconSymbols?: readonly string[]
  href: string
  /** Its rate is a test network's stand-in (lib/market-fixtures): no trend is stored, and it skips the TVL floor. */
  fixture?: boolean
}

export type HotMarket = HotMarketCandidate & {
  /** Latest APY minus the first point of its series, percent points; null without a series. */
  changePct: number | null
}

/** A pair's name as every list writes it, "WETH / USDC": its first two symbols, a space each side of the slash. */
export function pairName(symbols: readonly string[]): string {
  return symbols
    .slice(0, 2)
    .map((symbol) => symbol.trim())
    .join(" / ")
}

/** A pair label in the same form ("WETH/USDT" and "WETH / USDT" read as one name). */
export function spacedPairLabel(label: string): string {
  return label.trim().replace(/\s*\/\s*/g, " / ")
}

/** Markets below this TVL are too thin for their APY to mean much. */
export const HOT_MARKET_MIN_TVL_USD = 50_000
export const HOT_MARKET_LIMIT = 4

const byApy = (left: HotMarketCandidate, right: HotMarketCandidate) =>
  right.apyPct - left.apyPct || right.tvlUsd - left.tvlUsd

/** The top `limit` markets of `products` by APY. */
export function rankHotMarkets(
  candidates: readonly HotMarketCandidate[],
  options: { products?: readonly HotMarketProduct[]; limit?: number; minTvlUsd?: number } = {},
): HotMarket[] {
  const { products = HOT_MARKET_PRODUCTS, limit = HOT_MARKET_LIMIT, minTvlUsd = HOT_MARKET_MIN_TVL_USD } = options
  const wanted = new Set(products)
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

export type HotMarketCaption =
  | { kind: "price" | "deposits"; usd: number }
  | { kind: "stake" }
  | { kind: "product"; product: "loop" | "borrow" }

/** A Lend market shows its token's price; an Umbrella stake says its rate is the staking reward, so "GHO 9.59%" never reads as GHO's market rate; a Borrow pool or a Loop (a pair, no one price) and a token without a price show their deposits (TVL). */
export function hotMarketCaption(
  market: Pick<HotMarketCandidate, "product" | "priceUsd" | "tvlUsd">,
): HotMarketCaption | null {
  if (market.product === "umbrella") return { kind: "stake" }
  const tokenMarket = market.product === "lend"
  if (tokenMarket && market.priceUsd !== undefined && Number.isFinite(market.priceUsd) && market.priceUsd > 0) {
    return { kind: "price", usd: market.priceUsd }
  }
  if (Number.isFinite(market.tvlUsd) && market.tvlUsd > 0) return { kind: "deposits", usd: market.tvlUsd }
  if (market.product === "loop" || market.product === "borrow") return { kind: "product", product: market.product }
  return null
}

export type SparklinePoint = { index: number; value: number; x: number; y: number }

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
