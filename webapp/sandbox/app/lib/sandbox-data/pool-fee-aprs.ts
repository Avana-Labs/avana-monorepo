/**
 * Sandbox: each Ethereum pool pair's 30-day swap-fee APR, at DefiLlama-like levels for 1 December 2026.
 *
 * One figure per pair, read by the Sandbox Loop markets (the pool's average; a Stable or Smart Loop's Avana band earns
 * `LOOP_BAND_FEE_MULTIPLIER` times it) and by the Sandbox Borrow pool rows of the same pair on Ethereum: its Uniswap
 * v3 pool reads the pair's figure, each other pool its own share of it (`poolFeeAprShare`). The design record (contracts/design/loop-hook.md) quotes ETH/USDT 0.3% at 34.8%,
 * WBTC/USDC 0.3% at 25.1%, a USDC/USDT Avana band at 8.4% (pool average 4.2%) and a cbBTC/WBTC band at 6.6% (pool
 * average 3.3%); the other pairs sit beside them by pair type.
 *
 * The captured snapshot predates these figures, so a pool row's fees and volume (and their history) are scaled by the
 * same ratio: the venue pool's TVL (24h fees annualized over the fee APR) stays the captured one.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Fractions (0.348 = 34.8%), keyed by `poolPairKey`. */
export const SANDBOX_POOL_FEE_APR: Readonly<Record<string, number>> = {
  // Blue-chip: ETH or BTC against a dollar stablecoin, and the other volatile majors.
  "ETH/USDT": 0.348,
  "ETH/USDC": 0.296,
  "ETH/GHO": 0.312,
  "DAI/ETH": 0.274,
  "USDC/WBTC": 0.251,
  "USDT/WBTC": 0.238,
  "CBBTC/USDC": 0.219,
  "CBBTC/USDT": 0.226,
  "ETH/WBTC": 0.118,
  "CBBTC/ETH": 0.124,
  "AAVE/GHO": 0.184,
  "UNI/USDC": 0.162,
  "CRV/CRVUSD": 0.214,
  // Stable: pegged pairs (the pool's average; an Avana band earns twice it).
  "USDC/USDT": 0.042,
  "DAI/USDT": 0.038,
  "DAI/USDC": 0.036,
  "CRVUSD/USDT": 0.04,
  "CRVUSD/USDC": 0.039,
  "GHO/USDC": 0.044,
  "DAI/GHO": 0.036,
  "EURC/GHO": 0.032,
  "EURC/USDC": 0.031,
  "USDC/USDE": 0.046,
  "FRAX/USDC": 0.029,
  "SDAI/USDC": 0.034,
  // Smart: correlated pairs (the pool's average; an Avana band earns twice it).
  "CBBTC/WBTC": 0.033,
  "ETH/STETH": 0.022,
  "ETH/WSTETH": 0.024,
  "ETH/RETH": 0.026,
  "CBETH/ETH": 0.025,
  "ETH/WEETH": 0.028,
}

/** The chain whose pools the table describes (the Sandbox Loop markets' chain). */
export const SANDBOX_POOL_FEE_APR_CHAIN_ID = 1

const ALIASES: Readonly<Record<string, string>> = { WETH: "ETH" }

function canonical(symbol: string): string {
  const upper = symbol.trim().toUpperCase()
  return ALIASES[upper] ?? upper
}

/** The table key of a pair: both symbols upper case (WETH read as ETH), in alphabetical order. */
export function poolPairKey(a: string, b: string): string {
  return [canonical(a), canonical(b)].sort().join("/")
}

/** The pair's 30-day fee APR (fraction); null when the table does not list it. */
export function sandboxPoolFeeApr(a: string, b: string): number | null {
  return SANDBOX_POOL_FEE_APR[poolPairKey(a, b)] ?? null
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)

/** The two token symbols of a pool snapshot row: its visuals, else its "WETH/USDT" symbol. */
function rowPair(row: any): [string, string] | null {
  const visuals = Array.isArray(row?.visuals) ? row.visuals.map((visual: any) => visual?.symbol).filter(Boolean) : []
  if (visuals.length === 2) return [String(visuals[0]), String(visuals[1])]
  const parts = typeof row?.symbol === "string" ? row.symbol.split("/") : []
  return parts.length === 2 ? [String(parts[0]), String(parts[1])] : null
}

/** FNV-1a of a pool slug: the same figure for the same pool on every render, server and client alike. */
function slugSeed(slug: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < slug.length; index += 1) {
    hash ^= slug.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/**
 * A pool's own share of its pair's fee APR (N8: a pair's v2, v3 and reCLAMM pools all read 34.80%). The Uniswap v3
 * pool, the one the design record quotes, keeps the pair's figure; every other venue's pool earns 78% to 104% of it,
 * by its slug, as pools of one pair earn different fees on chain.
 */
export function poolFeeAprShare(slug: unknown): number {
  const id = String(slug ?? "")
  if (!id || /(^|-)uni-v3-/.test(id) || id.startsWith("uni-v3")) return 1
  return 0.78 + ((slugSeed(id) % 1000) / 1000) * 0.26
}

/** The fee APR in percent a Borrow pool row should read; null when the row is not an Ethereum pool the table lists. */
export function poolRowFeeAprPct(row: any): number | null {
  if (!row || typeof row !== "object" || row.scope !== "pool") return null
  if (row.chainId != null && row.chainId !== SANDBOX_POOL_FEE_APR_CHAIN_ID) return null
  const pair = rowPair(row)
  const apr = pair ? sandboxPoolFeeApr(pair[0], pair[1]) : null
  return apr == null ? null : Math.round(apr * poolFeeAprShare(row.slug) * 10_000) / 100
}

/** The factor between the row's listed fee APR and its captured one (1 when unlisted or not captured). */
export function poolRowFeeAprRatio(row: any): number {
  const target = poolRowFeeAprPct(row)
  const captured = num(row?.supplyApyPct)
  return target != null && captured != null && captured > 0 ? target / captured : 1
}

/** A pool snapshot row at its pair's fee APR, its fees and volume scaled to match; other rows as they are. */
export function withSandboxPoolFeeApr<T>(row: T): T {
  const target = poolRowFeeAprPct(row)
  if (target == null) return row
  const ratio = poolRowFeeAprRatio(row)
  const source = row as any
  const fees = num(source.feesUsd)
  const volume = num(source.volumeUsd)
  return {
    ...source,
    supplyApyPct: target,
    ...(fees != null ? { feesUsd: Math.round(fees * ratio * 100) / 100 } : {}),
    ...(volume != null ? { volumeUsd: Math.round(volume * ratio) } : {}),
  } as T
}

/** Pool hero metrics that move with the fee APR. */
const SCALED_HERO_METRICS = new Set(["apy", "fees", "volume"])

/** A pool hero series (`{ points }`) scaled by the row's ratio when its metric moves with the fee APR. */
export function scalePoolHeroSeries<T>(series: T, metric: unknown, row: any): T {
  const source = series as any
  if (!source || !Array.isArray(source.points) || !SCALED_HERO_METRICS.has(String(metric))) return series
  const ratio = poolRowFeeAprRatio(row)
  if (ratio === 1) return series
  const digits = metric === "apy" ? 100 : 1
  return {
    ...source,
    points: source.points.map((point: any) =>
      typeof point?.v === "number" ? { ...point, v: Math.round(point.v * ratio * digits) / digits } : point,
    ),
  } as T
}

/** A pool's Key Statistics list (`markets.getQuickStats`) with its Supply APY stat at the row's fee APR. */
export function withSandboxPoolQuickStats<T>(stats: T, row: any): T {
  const target = poolRowFeeAprPct(row)
  if (target == null || !Array.isArray(stats)) return stats
  return stats.map((stat: any) => (stat?.id === "supplyApy" ? { ...stat, value: `${target.toFixed(2)}%` } : stat)) as T
}
