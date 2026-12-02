import type { OracleConfiguration, OracleFeed } from "@/app/components/detail-page/oracle-configuration"

/**
 * Sandbox: a market's oracle as the contracts would serve it (LPOracle over Aave V4's oracle for LP
 * collateral, Aave V4's oracle for an asset) at the price the Sandbox shows. Deterministic per slug;
 * the latest update follows the clock.
 */

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** A deterministic pseudo-random sequence in [0, 1) for a seed. */
function sequence(seed: number) {
  let state = seed || 1
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) >>> 0
    state = Math.imul(state ^ (state >>> 13), 3266489917) >>> 0
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296
  }
}

function hex(seed: number, length: number): string {
  const next = sequence(seed)
  let out = ""
  while (out.length < length) out += Math.floor(next() * 16).toString(16)
  return out
}

const STABLES = new Set(["USDC", "USDT", "DAI", "GHO", "USDG", "FRXUSD", "RLUSD", "EURC", "CRVUSD", "USDE", "PYUSD", "LUSD"])

/** The feed Aave's oracle reads for a token (GHO is priced at a fixed $1). */
export function feedFor(symbol: string): OracleFeed {
  return symbol.toUpperCase() === "GHO"
    ? { pair: "GHO / USD", provider: "Fixed $1 price" }
    : { pair: `${symbol} / USD`, provider: "Chainlink" }
}

export function sandboxOracleConfiguration({
  slug,
  symbol,
  pairSymbol,
  priceUsd,
  unitLabel,
  lp = false,
  nowSeconds,
}: {
  slug: string
  symbol: string
  /** LP collateral: the pair's other token. */
  pairSymbol?: string
  /** The shown price: one token, or one LP vault token when `unitLabel` names it. */
  priceUsd: number
  /** What one unit of `priceUsd` is (an LP pair's vault token); defaults to `symbol`. */
  unitLabel?: string
  lp?: boolean
  nowSeconds: number
}): OracleConfiguration {
  const seed = hash(`${slug}:${symbol}`)
  const next = sequence(seed)
  const stable = STABLES.has(symbol.toUpperCase()) && (!pairSymbol || STABLES.has(pairSymbol.toUpperCase()))
  // The simulated oracle is kept current: its last update lands 15 s to 2 min before the clock.
  const updatedAt = nowSeconds - (15 + Math.floor(next() * 105))
  // The spot price sits a fraction of a percent from the oracle's (stables closer).
  const marketPriceUsd = priceUsd * (1 + (next() - 0.5) * (stable ? 0.0008 : 0.004))
  const address = `0x${hex(seed, 40)}`
  return {
    kind: lp ? "lp" : "asset",
    symbol: unitLabel ?? symbol,
    oraclePriceUsd: priceUsd,
    oracleUpdatedAt: updatedAt,
    marketPriceUsd,
    oracleContract: { address },
    feeds: lp && pairSymbol ? [feedFor(symbol), feedFor(pairSymbol)] : [feedFor(symbol)],
  }
}
