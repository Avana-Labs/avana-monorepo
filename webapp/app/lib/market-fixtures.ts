import { fixedDigits } from "@/app/lib/format"
import type { ChartFeed, ChartPoint } from "@/app/components/charts/types"
import { poolPairKey } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import { categorizeMarket } from "@/app/lib/markets/category"
import { sandboxFeaturedReferenceSeries } from "@/app/lib/sandbox-mode/featured-reference-paths"
import { aaveCurveOf, curveBorrowAprPct, curveSupplyApyPct, type AaveCurve } from "@/app/lib/rates/aave-reference"

/** Every invented market figure the web app shows on a test network, in one place. Nothing else is invented: deposits, debts, pledges, prices, limits, health factors and positions are the chain's. */

/** Ethereum Sepolia, Base Sepolia and local chains. A mainnet id must never be added here. */
const FIXTURE_CHAINS: ReadonlySet<number> = new Set([11155111, 84532, 31337])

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

const FIXTURE_VENUE_SHARE: ReadonlyArray<readonly [RegExp, number]> = [
  [/\bv2\b/i, 0.78],
  [/\bv3\b/i, 0.92],
  [/\bv4\b/i, 1.04],
]
/** How far a pool's figure moves from its venue's share, so the gap between versions is not the same for every pair. */
const FIXTURE_POOL_SPREAD = 0.05

/** The pool's fee APR on a test network (percent); null where the chain's own figure is shown. */
export function fixtureFeeAprPct(
  chainId: number | undefined,
  a: string | undefined,
  b: string | undefined,
  venue?: string,
): number | null {
  if (!marketFixturesOn(chainId) || !a || !b) return null
  const pair = poolPairKey(a, b)
  const base = FIXTURE_FEE_APR[pair] ?? FIXTURE_FEE_APR_BY_KIND[pairKind(a, b)]
  const share = FIXTURE_VENUE_SHARE.find(([name]) => venue && name.test(venue))
  if (!share) return base
  const spread = ((seedOf(`${pair}:${share[0].source}`) % 1_001) / 1_000 - 0.5) * 2 * FIXTURE_POOL_SPREAD
  return Math.round(base * (share[1] + spread) * 100) / 100
}

function seedOf(key: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** A Hub asset's utilization on a test network (percent) while its real one is under `REAL_UTILIZATION_PCT`: Aave's usage of the token (its nearest match's for a token Aave does not lend). */
export function fixtureUtilizationPct(
  chainId: number | undefined,
  symbol: string | undefined,
  realPct: number | undefined,
): number | null {
  if (!marketFixturesOn(chainId) || !symbol?.trim() || (realPct ?? 0) >= REAL_UTILIZATION_PCT) return null
  return aaveCurveOf(symbol).usagePct
}

export type FixtureHubRates = {
  curve: AaveCurve
  utilizationPct: number
  /** The Hub's drawn rate (APR, percent): what every Spoke drawing it pays before a market's collateral risk. */
  borrowAprPct: number
  supplyApyPct: number
  /** Aave's liquidity fee (percent). */
  reserveFactorPct: number
}

export function fixtureHubRates(
  chainId: number | undefined,
  symbol: string | undefined,
  realHubUtilizationPct: number | undefined,
): FixtureHubRates | null {
  const utilizationPct = fixtureUtilizationPct(chainId, symbol, realHubUtilizationPct)
  if (utilizationPct == null) return null
  const curve = aaveCurveOf(symbol)
  const borrowAprPct = curveBorrowAprPct(curve, utilizationPct)
  return {
    curve,
    utilizationPct,
    borrowAprPct,
    supplyApyPct: curveSupplyApyPct(curve, utilizationPct, borrowAprPct),
    reserveFactorPct: curve.feePct,
  }
}

/** The Hub's utilization (percent) implied by a row's Hub rates, as the chain prices a Hub asset: supply APR = usage × drawn rate × (1 − fee), the APY compounded continuously. */
export function hubUtilizationFromRates(
  borrowAprPct: number | undefined,
  supplyApyPct: number | undefined,
  reserveFactorPct: number | undefined,
): number {
  const keep = 1 - (reserveFactorPct ?? 0) / 100
  if (!((borrowAprPct ?? 0) > 0) || !(keep > 0) || !Number.isFinite(supplyApyPct)) return 0
  const supplyAprPct = Math.log1p((supplyApyPct ?? 0) / 100) * 100
  return Math.min(100, Math.max(0, (supplyAprPct / (borrowAprPct! * keep)) * 100))
}

/** A market's borrow rate (APR, percent) for a debt on a fixture Hub: the Hub's rate × (1 + the market's collateral risk), the risk read off the chain's own two rates (`chainMarketAprPct` ÷ `chainHubAprPct`) when both are given. */
export function fixtureMarketBorrowAprPct(
  rates: FixtureHubRates,
  chain: { chainMarketAprPct?: number; chainHubAprPct?: number; premiumBps?: number } = {},
): number {
  const { chainMarketAprPct, chainHubAprPct, premiumBps } = chain
  const risk =
    premiumBps != null && Number.isFinite(premiumBps)
      ? premiumBps / 10_000
      : chainMarketAprPct != null && chainHubAprPct != null && chainHubAprPct > 0
        ? Math.max(0, chainMarketAprPct / chainHubAprPct - 1)
        : 0
  return rates.borrowAprPct * (1 + risk)
}

export function fixtureInterestRateModel(rates: FixtureHubRates) {
  return {
    utilizationPct: rates.utilizationPct,
    borrowAprPct: rates.borrowAprPct,
    optimalUtilizationPct: rates.curve.optimalPct,
    slopeBelowOptimalPct: rates.curve.slopeBelowPct,
    slopeAboveOptimalPct: rates.curve.slopeAbovePct,
    baseBorrowRatePct: rates.curve.basePct,
  }
}

type PoolRow = {
  chainId?: number
  name?: string
  symbol?: string
  visuals?: ReadonlyArray<{ symbol: string }>
  venueLabel?: string
  spokeName?: string
  supplyApyPct: number
}

function pairOf(row: PoolRow): readonly [string | undefined, string | undefined] {
  if (row.visuals && row.visuals.length >= 2) return [row.visuals[0]?.symbol, row.visuals[1]?.symbol]
  const parts = (row.name ?? row.symbol ?? "").split(/[/-]/).map((part) => part.trim())
  return [parts[0], parts[1]]
}

export function withPoolFixture<Row extends PoolRow>(row: Row): Row & { fixture?: true } {
  const loop = /\bloop\b/i.test(row.spokeName ?? "")
  const aprPct = fixtureFeeAprPct(row.chainId, ...pairOf(row), loop ? undefined : row.venueLabel)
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

export function lendFixtureRates(row: Pick<ReserveRow, "chainId" | "slug" | "symbol" | "utilizationPct">): FixtureHubRates | null {
  return fixtureHubRates(row.chainId, row.symbol?.trim() || row.slug, row.utilizationPct)
}

const FIXTURE_PREMIUM_SHARE: Readonly<Record<ReturnType<typeof categorizeMarket>, number>> = {
  forex: 0.2,
  eth: 0.15,
  btc: 0.15,
  utility: 0.4,
  smart: 0.3,
}

export function fixturePremiumShare(symbol: string | undefined): number {
  return FIXTURE_PREMIUM_SHARE[categorizeMarket(symbol)]
}

export function fixtureDepositRates(rates: FixtureHubRates, symbol: string | undefined): {
  supplyApyPct: number
  riskPremiumApyPct: number
} {
  const share = fixturePremiumShare(symbol)
  const supplyApyPct = curveSupplyApyPct(rates.curve, rates.utilizationPct, rates.borrowAprPct * (1 + share))
  return { supplyApyPct, riskPremiumApyPct: Math.max(0, supplyApyPct - rates.supplyApyPct) }
}

export function withLendFixture<Row extends ReserveRow>(row: Row): Row & { fixture?: true; riskPremiumApyPct?: number } {
  const rates = lendFixtureRates(row)
  if (!rates) return row
  const share = rates.utilizationPct / 100
  const deposit = fixtureDepositRates(rates, row.symbol?.trim() || row.slug)
  return {
    ...row,
    utilizationPct: rates.utilizationPct,
    borrowedUsd: row.suppliedUsd * share,
    availableUsd: Math.min(row.availableUsd, row.suppliedUsd * (1 - share)),
    borrowAprPct: rates.borrowAprPct,
    supplyApyPct: deposit.supplyApyPct,
    riskPremiumApyPct: deposit.riskPremiumApyPct,
    reserveFactorPct: rates.reserveFactorPct,
    fixture: true,
  }
}

export function withFixtureReserveFactor<P extends { id: string; value: string }>(
  parameters: ReadonlyArray<P>,
  rates: FixtureHubRates | null,
): P[] {
  if (!rates) return [...parameters]
  return parameters.map((parameter) =>
    parameter.id === "reserveFactor" ? { ...parameter, value: `${fixedDigits(rates.reserveFactorPct, 2)}%` } : parameter,
  )
}

export function withFixtureReserveFactorChanges<E extends { parameter: string; current: string }>(
  changelog: ReadonlyArray<E>,
  rates: FixtureHubRates | null,
): E[] {
  if (!rates) return [...changelog]
  const used = `${fixedDigits(rates.reserveFactorPct, 2)}%`
  return changelog.map((entry) => (/^\s*reserve factor\s*$/i.test(entry.parameter) ? { ...entry, current: used } : entry))
}

/** Decided on the Hub's usage (`hubUtilizationFromRates`), never the Spoke's own: a USDC Spoke owing 0.7% of its cap draws on a Hub lent 35% out. */
export function debtReserveFixtureRates(
  row: Pick<ReserveRow, "chainId" | "slug" | "symbol" | "supplyApyPct" | "borrowAprPct" | "reserveFactorPct">,
): FixtureHubRates | null {
  const symbol = row.symbol?.trim() || row.slug.split(":").pop()
  return fixtureHubRates(row.chainId, symbol, hubUtilizationFromRates(row.borrowAprPct, row.supplyApyPct, row.reserveFactorPct))
}

export function withDebtReserveFixture<Row extends ReserveRow & { hubLiquidityUsd?: number }>(row: Row): Row & { fixture?: true } {
  const rates = debtReserveFixtureRates(row)
  if (!rates) return row
  const left = 1 - rates.utilizationPct / 100
  const hubLiquidityUsd = row.hubLiquidityUsd != null ? row.hubLiquidityUsd * left : undefined
  const availableUsd = hubLiquidityUsd != null ? Math.min(row.availableUsd, hubLiquidityUsd) : row.availableUsd * left
  const drawCapUsd = row.borrowedUsd + availableUsd
  return {
    ...row,
    suppliedUsd: drawCapUsd,
    availableUsd,
    utilizationPct: drawCapUsd > 0 ? (row.borrowedUsd / drawCapUsd) * 100 : 0,
    borrowAprPct: rates.borrowAprPct,
    supplyApyPct: rates.supplyApyPct,
    reserveFactorPct: rates.reserveFactorPct,
    ...(hubLiquidityUsd != null ? { hubLiquidityUsd } : {}),
    fixture: true,
  }
}

function utilizationPctAt(symbol: string, endPct: number, days: number): number {
  const phase = (seedOf(symbol.trim().toUpperCase()) % 628) / 100
  const wave = (d: number) => 0.6 * Math.sin((2 * Math.PI * d) / 23 + phase) + 0.4 * Math.sin((2 * Math.PI * d) / 9 + 2 * phase)
  return Math.min(100, Math.max(0, endPct * (1 + 0.05 * (wave(Math.max(0, days)) - wave(0)))))
}

const timeOf = (t: string) => Date.parse(t.includes("T") ? t : `${t}T00:00:00Z`)
const lastOf = <T,>(items: readonly T[]): T | undefined => items[items.length - 1]

type HistorySeries = { points: { t: string; v: number }[]; aggregate?: number }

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

export function withUtilizationFeedFixture(feed: ChartFeed | undefined, row: { fixture?: boolean; symbol: string; utilizationPct: number }): ChartFeed | undefined {
  if (!feed || !row.fixture) return feed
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
      if (utilizationPct == null) return factor
      // Tagged as services/convex tags a Hub's own usage: moderate from the curve's kink, high from 95% (or the kink).
      const kink = aaveCurveOf(symbol!).optimalPct
      const level = utilizationPct >= Math.max(kink, 95) ? "high" : utilizationPct >= kink ? "moderate" : "low"
      return { ...factor, value: `${fixedDigits(utilizationPct, 2)}%`, ...("level" in factor ? { level } : {}) }
    }),
  }
}

export function withSupplyApyLineFixture<L extends { points: readonly number[]; timestamps?: readonly number[] }>(
  line: L,
  row: { fixture?: boolean; symbol: string; supplyApyPct: number },
): L {
  if (!row.fixture || line.points.length < 2) return line
  const { timestamps } = line
  const last = timestamps?.at(-1)
  const daysBefore = (index: number) =>
    timestamps && last != null && timestamps.length === line.points.length
      ? (last - timestamps[index]!) / (last > 1e11 ? DAY_SECONDS * 1_000 : DAY_SECONDS)
      : (line.points.length - 1 - index) / 24
  return { ...line, points: line.points.map((_, index) => utilizationPctAt(row.symbol, row.supplyApyPct, daysBefore(index))) }
}

const FIXTURE_STAT_IDS: ReadonlySet<string> = new Set([
  "supplyApy",
  "utilization",
  "available",
  "borrowed",
  "borrowApy",
  "reserveFactor",
])

export function withoutFixtureStats<Stat extends { id: string }>(
  stats: ReadonlyArray<Stat>,
  row: { fixture?: boolean },
): ReadonlyArray<Stat> {
  return row.fixture ? stats.filter((stat) => !FIXTURE_STAT_IDS.has(stat.id)) : stats
}

const LINE_DAYS = 14
const DAY_SECONDS = 86_400

export function fixtureLine(
  marketId: string,
  endValue: number,
  now: number,
  options: { smooth?: boolean; shape?: number } = {},
): { values: number[]; timestamps: number[]; seeded: true } {
  const values = sandboxFeaturedReferenceSeries(options.shape ?? seedOf(marketId), endValue, options)
  const step = (LINE_DAYS * DAY_SECONDS) / Math.max(1, values.length - 1)
  return {
    values,
    timestamps: values.map((_, index) => Math.round(now - (values.length - 1 - index) * step)),
    seeded: true,
  }
}
