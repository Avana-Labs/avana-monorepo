/* eslint-disable @typescript-eslint/no-explicit-any */
import { PRICE_FIXTURE } from "@sandbox/app/lib/prices/price-fixture"
import { categorizeMarket } from "@/app/lib/markets/category"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { liquidationThresholdPctFromMaxLtvPct } from "@sandbox/app/lib/borrow-system/liquidation-threshold"
import { poolAboutKind } from "@/app/lib/detail-page/about-description"

/**
 * Sandbox: the band markets (`collateralMarkets:list`) of every Sandbox Borrow pool, as a chain lists them: a Full
 * range market and a Custom range market around the pair's price, each with its share of the pool's TVL, its LTV,
 * collateral factor and max liquidation bonus. Built from the pool rows of the Sandbox snapshot
 * (`markets:listBorrowMarketSnapshots`), with fixed per-pool values (no randomness), so a page reads the same on
 * every render.
 */

/** The kind of pair a pool holds, which sets its Custom range width. */
export type SandboxPairKind = "stable" | "smart" | "blue-chip"

/** Custom range per pair kind, as a share of the pair's price: pegged pairs ±1%, correlated ±5%, the rest wide. */
export const SANDBOX_CUSTOM_RANGE: Readonly<Record<SandboxPairKind, { lower: number; upper: number }>> = {
  stable: { lower: 0.99, upper: 1.01 },
  smart: { lower: 0.95, upper: 1.05 },
  "blue-chip": { lower: 0.345, upper: 2.898 },
}

/** Uniswap's widest usable ticks: a Full range market's band. */
export const FULL_RANGE_TICK = 887_272
const TICK_BASE = Math.log(1.0001)

/** USD prices of pool tokens the shared price fixture does not carry. */
const EXTRA_PRICES_USD: Readonly<Record<string, number>> = {
  "USD+": 1,
  FRAX: 1,
  SDAI: 1.16,
  BRETT: 0.021,
  DEGEN: 0.0021,
  MOG: 0.0000004,
  WELL: 0.011,
  AURA: 0.12,
}

/** Dollar stablecoins whose pegged pools carry a 5% max liquidation bonus; other pools carry 7%. */
const FIVE_PCT_BONUS = new Set(["USDC", "USDT", "DAI", "GHO", "CRVUSD", "FRAX", "PYUSD"])

/** A deterministic number in [0, 1) per pool and field. */
function unit(slug: string, field: string): number {
  let h = 2166136261
  for (const ch of `${slug}:${field}`) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

/** A bytes32 pool key per pool slug (the Sandbox has no pool contracts). */
function poolKey(slug: string): string {
  let out = ""
  for (let round = 0; out.length < 64; round += 1) {
    out += Math.floor(unit(slug, `pool:${round}`) * 4294967296)
      .toString(16)
      .padStart(8, "0")
  }
  return `0x${out.slice(0, 64)}`
}

function family(symbol: string): string {
  const upper = symbol.trim().toUpperCase()
  if (upper === "SOL" || upper.endsWith("SOL")) return "sol"
  // Dollar stablecoins the shared buckets do not list yet ("JupUSD").
  if (upper.includes("USD")) return "forex"
  return categorizeMarket(symbol)
}

/** Stable when both tokens are pegged stablecoins, Smart when both are one family (ETH, BTC, SOL), else Blue-chip. */
export function sandboxPairKind(a: string, b: string): SandboxPairKind {
  const [fa, fb] = [family(a), family(b)]
  if (fa === "forex" && fb === "forex") return "stable"
  if (fa === fb && (fa === "eth" || fa === "btc" || fa === "sol")) return "smart"
  return "blue-chip"
}

/** A token's Sandbox USD price; null when neither price table has it. */
export function sandboxTokenPriceUsd(symbol: string): number | null {
  const upper = symbol.trim().toUpperCase()
  const price = PRICE_FIXTURE[upper] ?? EXTRA_PRICES_USD[upper]
  return typeof price === "number" && Number.isFinite(price) && price > 0 ? price : null
}

/** token1 per token0 at the pool's price; 1 when a token has no Sandbox price. */
function pairPrice(token0: string, token1: string): number {
  const p0 = sandboxTokenPriceUsd(token0)
  const p1 = sandboxTokenPriceUsd(token1)
  return p0 != null && p1 != null ? p0 / p1 : 1
}

const tickAt = (price: number) => Math.log(price) / TICK_BASE
const usd8 = (usd: number) => BigInt(Math.max(0, Math.round(usd * 1e8))).toString()
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0)

/** The two band markets of one Sandbox pool row; empty for a row that is not a two-token pool. */
export function sandboxPoolBandDocs(row: any, index: number): CollateralMarketDoc[] {
  if (!row || row.scope !== "pool" || typeof row.slug !== "string") return []
  const symbols: string[] = Array.isArray(row.visuals) ? row.visuals.map((visual: any) => String(visual?.symbol ?? "")) : []
  if (symbols.length !== 2 || symbols.some((symbol) => !symbol)) return []
  const [token0, token1] = symbols as [string, string]
  const slug = row.slug as string
  const kind = sandboxPairKind(token0, token1)
  const price = pairPrice(token0, token1)
  const range = SANDBOX_CUSTOM_RANGE[kind]
  const tvl = num(row.tvlUsd ?? row.suppliedUsd)
  // A full-range venue (Uniswap v2, Aerodrome Basic) has no Custom range: its one band holds the whole pool (B17).
  const fullRangeOnly = poolAboutKind(String(row.venueLabel ?? row.venue ?? "")) === "poolFullRange"
  // Full range holds 32–46% of the pool's pledged TVL; the Custom range holds the rest, as concentrated liquidity does.
  const fullShare = fullRangeOnly ? 1 : 0.32 + unit(slug, "full-share") * 0.14
  // Both bands carry the pool's own Max LTV and the engine's liquidation threshold (liquidation-threshold.ts), the
  // figures the Borrow action's health factor, Protocol Parameters and the list read: a band at Max LTV + 5 and a
  // Custom range 3 points lower read 83% / 80% beside an action at 88% (22 Dec QA, R2#2, R5#9).
  const ltvBps = Math.round(num(row.maxLtvPct) * 100)
  const ltBps = Math.round(liquidationThresholdPctFromMaxLtvPct(ltvBps / 100) * 100)
  const bonusBps =
    kind === "stable" && FIVE_PCT_BONUS.has(token0.toUpperCase()) && FIVE_PCT_BONUS.has(token1.toUpperCase()) ? 500 : 700
  const base = {
    chainId: num(row.chainId) || 1,
    integrationId: 0,
    active: true,
    paused: false,
    frozen: false,
    pool: poolKey(slug),
    tokenDecimals: [18, 18] as const,
    maxLiquidationBonusBps: 10_000 + bonusBps,
    poolTick: Math.round(tickAt(price)),
  }
  const full: CollateralMarketDoc = {
    ...base,
    marketId: String(index * 2 + 1),
    slug,
    kind: "full-range",
    bandLower: -FULL_RANGE_TICK,
    bandUpper: FULL_RANGE_TICK,
    suppliedUsd8: usd8(tvl * fullShare),
    tvlUsd: tvl * fullShare,
    ltvBps,
    collateralFactorBps: ltBps,
    positionCount: 6 + Math.floor(unit(slug, "full-positions") * 9),
  }
  if (fullRangeOnly) return [full]
  return [
    full,
    {
      ...base,
      marketId: String(index * 2 + 2),
      slug: `${slug}-custom`,
      kind: "custom-range",
      bandLower: Math.floor(tickAt(price * range.lower)),
      bandUpper: Math.ceil(tickAt(price * range.upper)),
      suppliedUsd8: usd8(tvl * (1 - fullShare)),
      tvlUsd: tvl * (1 - fullShare),
      ltvBps,
      collateralFactorBps: ltBps,
      positionCount: 14 + Math.floor(unit(slug, "custom-positions") * 17),
    },
  ]
}

/** Every Sandbox pool's band markets, on `chainId` when given (as `collateralMarkets.list` filters). */
export function sandboxCollateralMarketDocs(rows: readonly any[], chainId?: number): CollateralMarketDoc[] {
  const pools = rows.filter((row) => row?.scope === "pool")
  return pools
    .flatMap((row, index) => sandboxPoolBandDocs(row, index))
    .filter((doc) => chainId == null || doc.chainId === chainId)
}
