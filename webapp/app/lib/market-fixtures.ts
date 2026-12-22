import { fixedDigits } from "@/app/lib/format"
import type { ChartFeed, ChartPoint } from "@/app/components/charts/types"
import { poolPairKey } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import { sandboxTokenBorrowApy } from "@sandbox/app/lib/sandbox-data/token-borrow-apys"
import { categorizeMarket } from "@/app/lib/markets/category"
import { sandboxFeaturedReferenceSeries } from "@/app/lib/sandbox-mode/featured-reference-paths"

/**
 * Every invented market figure the web app shows on a test network, in one place.
 *
 * A test network has no swap volume and almost no debt, so its real fee APR is 0% and its real utilization about 0%.
 * While this module is on, and only on a chain in `FIXTURE_CHAINS`, three primitives are replaced where a
 * services/convex row enters the app:
 *   1. a pool's fee APR (`FIXTURE_FEE_APR`, one figure per pair on Borrow, Loop and Portfolio);
 *   2. a Hub asset's utilization, until its real one reaches `REAL_UTILIZATION_PCT` (one figure per token on Earn,
 *      Borrow and Loop), with the liquidity, borrowed amount and supply APY that follow from it;
 *      (its page's charts and Risk Module row included);
 *   3. the line of a trend that has no history (`fixtureLine`).
 * Nothing else is invented: borrow rates, deposits, pledges, prices, limits, health factors and positions are the
 * chain's. Every other rate is computed from these by the app's own formulas (`loopNetApy` for a Loop), so a list and
 * the review of the same market cannot disagree. A replaced row carries `fixture: true`.
 *
 * TO TURN IT OFF: build with NEXT_PUBLIC_MARKET_FIXTURES=off. The app then shows the chain's own figures everywhere.
 * TO TURN OFF THE STORED CHART HISTORY (services/convex): set the Convex variable MARKET_FIXTURES=off, then run
 *   `npx convex run seed/sepoliaHistory:remove '{"chainId":11155111}'`.
 * TO REMOVE IT: delete this file and its tests (lib/__tests__/preview-*.test.ts, and `env` in vitest.config.ts), then follow the type errors:
 *   lib/borrow-system/market-hydration.ts, lib/lend-system/market-hydration.ts, lib/loop-system/{data,data-server,detail}.ts,
 *   components/hot-markets/{hot-market-candidates,use-hot-markets}.ts, lib/borrow-detail/convex-detail.ts,
 *   lib/lend-detail/convex-detail.ts, lib/detail-page/collateral-bands-server.ts. Then delete the optional `fixture`
 *   fields those files leave unused, and in services/convex/convex: seed/sepoliaHistory.ts, lib/seedHistory.ts and `real` on `series`.
 */

/** Ethereum Sepolia, Base Sepolia and local chains. A mainnet id must never be added here. */
const FIXTURE_CHAINS: ReadonlySet<number> = new Set([11155111, 84532, 31337])

/** True when the chain's rows read the figures of this module. False on every mainnet, and in the Sandbox (its rows are Ethereum's). */
export function marketFixturesOn(chainId: number | undefined): boolean {
  return process.env.NEXT_PUBLIC_MARKET_FIXTURES !== "off" && chainId !== undefined && FIXTURE_CHAINS.has(chainId)
}

/** A real utilization at or above this (percent) is shown as it is. */
export const REAL_UTILIZATION_PCT = 5

/** Fee APR per pair (percent), keyed by `poolPairKey`. */
const FIXTURE_FEE_APR: Readonly<Record<string, number>> = {
  "USDC/USDT": 7.6,
  "USDC/USDE": 7.5,
  "USDC/USDS": 7.1,
  "DAI/USDC": 6.9,
  "DAI/USDT": 7.2,
  "GHO/USDC": 8.8,
  "GHO/USDT": 8.4,
  "DAI/GHO": 7.8,
  "ETH/USDT": 10.2,
  "ETH/USDC": 9.6,
  "DAI/ETH": 9.3,
  "ETH/GHO": 10.6,
  "USDC/WBTC": 9.1,
  "USDT/WBTC": 9.4,
  "ETH/WBTC": 7.7,
}

/** Fee APR (percent) of a pair the table does not list, by kind. */
const FIXTURE_FEE_APR_BY_KIND = { stable: 7.3, correlated: 6.4, volatile: 9.2 } as const

function pairKind(a: string, b: string): keyof typeof FIXTURE_FEE_APR_BY_KIND {
  const [x, y] = [categorizeMarket(a), categorizeMarket(b)]
  if (x === "forex" && y === "forex") return "stable"
  return x === y && (x === "eth" || x === "btc") ? "correlated" : "volatile"
}

/** The pair's fee APR on a test network (percent); null where the chain's own figure is shown. */
export function fixtureFeeAprPct(chainId: number | undefined, a: string | undefined, b: string | undefined): number | null {
  if (!marketFixturesOn(chainId) || !a || !b) return null
  return FIXTURE_FEE_APR[poolPairKey(a, b)] ?? FIXTURE_FEE_APR_BY_KIND[pairKind(a, b)]
}

/** FNV-1a: the same figure for the same key on every render, server and client alike. */
function seedOf(key: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** Utilization per token (percent), WETH read as ETH. */
const FIXTURE_UTILIZATION: Readonly<Record<string, number>> = {
  GHO: 71.4,
  USDC: 66.2,
  USDT: 61.8,
  DAI: 57.3,
  USDE: 53.1,
  USDS: 49.6,
  ETH: 58.9,
  WBTC: 46.7,
  TBTC: 44.2,
}

/**
 * A token's utilization on a test network (percent) while its real one is under `REAL_UTILIZATION_PCT`;
 * null where the real figure is shown.
 */
export function fixtureUtilizationPct(
  chainId: number | undefined,
  symbol: string | undefined,
  realPct: number | undefined,
): number | null {
  if (!marketFixturesOn(chainId) || !symbol || (realPct ?? 0) >= REAL_UTILIZATION_PCT) return null
  const key = symbol.trim().toUpperCase()
  const token = key === "WETH" ? "ETH" : key
  return FIXTURE_UTILIZATION[token] ?? 48 + (seedOf(token) % 2_000) / 100
}

/** Borrow APR (percent) of a token with neither a real rate nor a listed one. */
const FALLBACK_BORROW_APR_PCT = 4.5

type PoolRow = {
  chainId?: number
  name?: string
  symbol?: string
  visuals?: ReadonlyArray<{ symbol: string }>
  supplyApyPct: number
}

/** The two tokens of a Borrow pool row: its icons, else its "USDC / WETH" name. */
function pairOf(row: PoolRow): readonly [string | undefined, string | undefined] {
  if (row.visuals && row.visuals.length >= 2) return [row.visuals[0]?.symbol, row.visuals[1]?.symbol]
  const parts = (row.name ?? row.symbol ?? "").split(/[/-]/).map((part) => part.trim())
  return [parts[0], parts[1]]
}

/** A Borrow pool row of services/convex at its pair's fee APR. */
export function withPoolFixture<Row extends PoolRow>(row: Row): Row & { fixture?: true } {
  const aprPct = fixtureFeeAprPct(row.chainId, ...pairOf(row))
  return aprPct == null ? row : { ...row, supplyApyPct: aprPct, fixture: true }
}

type ReserveRow = {
  chainId?: number
  slug: string
  symbol?: string
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  supplyApyPct: number
  borrowAprPct?: number
  reserveFactorPct?: number
}

/**
 * An Earn market row (one Hub asset) at its token's utilization: borrowed and available split its real deposits, and
 * the supply APY is the real borrow APR on the borrowed share, less the reserve factor.
 */
export function withLendFixture<Row extends ReserveRow>(row: Row): Row & { fixture?: true } {
  const symbol = row.symbol?.trim() || row.slug
  const utilizationPct = fixtureUtilizationPct(row.chainId, symbol, row.utilizationPct)
  if (utilizationPct == null) return row
  const listed = sandboxTokenBorrowApy(symbol)
  const borrowAprPct =
    (row.borrowAprPct ?? 0) > 0 ? row.borrowAprPct! : listed != null ? listed * 100 : FALLBACK_BORROW_APR_PCT
  const share = utilizationPct / 100
  const reserveShare = Math.min(1, Math.max(0, (row.reserveFactorPct ?? 10) / 100))
  return {
    ...row,
    utilizationPct,
    borrowedUsd: row.suppliedUsd * share,
    availableUsd: Math.min(row.availableUsd, row.suppliedUsd * (1 - share)),
    supplyApyPct: borrowAprPct * share * (1 - reserveShare),
    fixture: true,
  }
}

/**
 * A Spoke's debt reserve row at its token's (Hub-wide) utilization: less of the Hub's liquidity is left to borrow. The
 * Spoke's own debt stays real.
 */
export function withDebtReserveFixture<Row extends ReserveRow & { hubLiquidityUsd?: number }>(row: Row): Row & { fixture?: true } {
  const utilizationPct = fixtureUtilizationPct(row.chainId, row.symbol?.trim() || row.slug.split(":").pop(), row.utilizationPct)
  if (utilizationPct == null) return row
  const left = 1 - utilizationPct / 100
  return {
    ...row,
    utilizationPct,
    availableUsd: row.availableUsd * left,
    ...(row.hubLiquidityUsd != null ? { hubLiquidityUsd: row.hubLiquidityUsd * left } : {}),
    fixture: true,
  }
}

/** One day's utilization `days` before now: `endPct` now, and a slow wave of about ±8% of it before, fixed per token. */
function utilizationPctAt(symbol: string, endPct: number, days: number): number {
  const phase = (seedOf(symbol.trim().toUpperCase()) % 628) / 100
  const wave = (d: number) => 0.6 * Math.sin((2 * Math.PI * d) / 23 + phase) + 0.4 * Math.sin((2 * Math.PI * d) / 9 + 2 * phase)
  return Math.min(100, Math.max(0, endPct * (1 + 0.05 * (wave(Math.max(0, days)) - wave(0)))))
}

const timeOf = (t: string) => Date.parse(t.includes("T") ? t : `${t}T00:00:00Z`)
const lastOf = <T,>(items: readonly T[]): T | undefined => items[items.length - 1]

type HistorySeries = { points: { t: string; v: number }[]; aggregate?: number }

/**
 * An Earn market's borrowed and utilization charts at the utilization its page shows (S7-101: they read $0 and 0%
 * beside "61.80%"): drawn over its real deposits, day by day, ending at the page's own figures.
 */
export function withLendHistoryFixture<S extends HistorySeries, H extends { supplied: S; borrowed: S; utilization: S }>(
  history: H,
  row: { fixture?: boolean; symbol?: string; slug: string; suppliedUsd: number; borrowedUsd: number; utilizationPct: number },
): H {
  const end = lastOf(history.supplied.points)
  if (!row.fixture || !end) return history
  const at = (t: string) =>
    utilizationPctAt(row.symbol ?? row.slug, row.utilizationPct, (timeOf(end.t) - timeOf(t)) / (DAY_SECONDS * 1_000))
  const { points } = history.supplied
  return {
    ...history,
    borrowed: { ...history.borrowed, points: points.map(({ t, v }) => ({ t, v: (v * at(t)) / 100 })), aggregate: row.borrowedUsd },
    utilization: { ...history.utilization, points: points.map(({ t }) => ({ t, v: at(t) })), aggregate: row.utilizationPct },
  }
}

/** A debt reserve's utilization chart (its Hub's) at the utilization its page shows. Its borrowed chart stays real. */
export function withUtilizationFeedFixture(feed: ChartFeed | undefined, row: { fixture?: boolean; symbol: string; utilizationPct: number }): ChartFeed | undefined {
  if (!feed || !row.fixture) return feed
  // Each range ends at the page's figure: the hourly points run to now, the daily ones stop at midnight.
  const drawn = (points: ChartPoint[]) =>
    points.map((point) => ({
      ...point,
      value: utilizationPctAt(row.symbol, row.utilizationPct, (lastOf(points)!.time - point.time) / (DAY_SECONDS * 1_000)),
    }))
  return {
    ...feed,
    headlineValue: `${fixedDigits(row.utilizationPct, 2)}%`,
    rangeData: Object.fromEntries(Object.entries(feed.rangeData).map(([range, points]) => [range, drawn(points)])) as ChartFeed["rangeData"],
  }
}

/** The Risk Module's "Debt reserve utilization" row at the utilization the token's own page shows. */
export function withRiskFixture<F extends { id: string; value: string | null }, R extends { factors?: readonly F[] }>(
  risk: R,
  chainId: number | undefined,
  symbol: string | undefined,
): R {
  if (!risk.factors) return risk
  return {
    ...risk,
    factors: risk.factors.map((factor) => {
      if (factor.id !== "debtLiquidity" || factor.value === null) return factor
      const utilizationPct = fixtureUtilizationPct(chainId, symbol, Number.parseFloat(factor.value))
      return utilizationPct == null ? factor : { ...factor, value: `${fixedDigits(utilizationPct, 2)}%` }
    }),
  }
}

/** Convex `getQuickStats` ids that carry a figure this module replaces. */
const FIXTURE_STAT_IDS: ReadonlySet<string> = new Set(["supplyApy", "utilization", "available", "borrowed"])

/** The Convex stats that may overlay a page built from a replaced row: the ones this module leaves alone. */
export function withoutFixtureStats<Stat extends { id: string }>(
  stats: ReadonlyArray<Stat>,
  row: { fixture?: boolean },
): ReadonlyArray<Stat> {
  return row.fixture ? stats.filter((stat) => !FIXTURE_STAT_IDS.has(stat.id)) : stats
}

const LINE_DAYS = 14
const DAY_SECONDS = 86_400

/** A trend for a market with no history: a fixed shape picked by its id, ending at `endValue` at `now` (oldest first). */
export function fixtureLine(
  marketId: string,
  endValue: number,
  now: number,
  options: { smooth?: boolean } = {},
): { values: number[]; timestamps: number[]; seeded: true } {
  const values = sandboxFeaturedReferenceSeries(seedOf(marketId), endValue, options)
  const step = (LINE_DAYS * DAY_SECONDS) / Math.max(1, values.length - 1)
  return {
    values,
    timestamps: values.map((_, index) => Math.round(now - (values.length - 1 - index) * step)),
    seeded: true,
  }
}
