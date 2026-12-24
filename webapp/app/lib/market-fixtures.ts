import { fixedDigits } from "@/app/lib/format"
import type { ChartFeed, ChartPoint } from "@/app/components/charts/types"
import { poolPairKey } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import { categorizeMarket } from "@/app/lib/markets/category"
import { sandboxFeaturedReferenceSeries } from "@/app/lib/sandbox-mode/featured-reference-paths"
import { aaveCurveOf, aprToApyPct, curveBorrowAprPct, curveSupplyApyPct, type AaveCurve } from "@/app/lib/rates/aave-reference"

/**
 * Every invented market figure the web app shows on a test network, in one place.
 *
 * A test network has no swap volume and almost no debt, so its real fee APR is 0% and its real utilization about 0%.
 * While this module is on, and only on a chain in `FIXTURE_CHAINS`, three primitives are replaced where a
 * services/convex row enters the app:
 *   1. a pool's fee APR (`FIXTURE_FEE_APR` per pair, moved by the pool's venue on Borrow, Hot markets and Portfolio;
 *      Loop's pools read the pair's own figure);
 *   2. a Hub asset whose real utilization is under `REAL_UTILIZATION_PCT` reads as Aave's own market of the same token
 *      (lib/rates/aave-reference.ts, Josue, 22 Dec): Aave's usage, and Aave's rate curve priced at that usage, as the
 *      chain prices a Hub asset (AssetInterestRateStrategy): one borrow rate per Hub asset, which every Spoke row, rate
 *      card, Loop and pool debt of the token pays (× (1 + the market's collateral risk)), a supply APY of
 *      usage × rate × (1 − Aave's fee) compounded, and the liquidity and borrowed amount that follow from the usage
 *      (its page's charts and Risk Module row included). A Hub with real usage keeps the chain's figures;
 *   3. the line of a trend that has no history (`fixtureLine`).
 * Nothing else is invented: deposits, debts, pledges, prices, limits, health factors and positions are the chain's.
 * Every other rate is computed from these by the app's own formulas (`loopNetApy` for a Loop), so a list and the
 * review of the same market cannot disagree. A replaced row carries `fixture: true`.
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

/**
 * What a venue's pools earn beside the pair's own figure (Josue, 24 Dec: v2, v3 and v4 all read the same). v2 spreads
 * its liquidity over every price, so it earns least; v4's pools earn a little more than v3's. A pair's fee tiers share
 * one row, so they share one figure.
 */
const FIXTURE_VENUE_SHARE: ReadonlyArray<readonly [RegExp, number]> = [
  [/\bv2\b/i, 0.78],
  [/\bv3\b/i, 0.92],
  [/\bv4\b/i, 1.04],
]
/** How far a pool's figure moves from its venue's share, so the gap between versions is not the same for every pair. */
const FIXTURE_POOL_SPREAD = 0.05

/**
 * The pool's fee APR on a test network (percent); null where the chain's own figure is shown. `venue` ("Uniswap v3")
 * gives a plain pool its version's figure; without one (a Loop pool) it is the pair's.
 */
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

/** FNV-1a: the same figure for the same key on every render, server and client alike. */
function seedOf(key: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/**
 * A Hub asset's utilization on a test network (percent) while its real one is under `REAL_UTILIZATION_PCT`: Aave's
 * usage of the token (its nearest match's for a token Aave does not lend). Null where the real figure is shown.
 */
export function fixtureUtilizationPct(
  chainId: number | undefined,
  symbol: string | undefined,
  realPct: number | undefined,
): number | null {
  if (!marketFixturesOn(chainId) || !symbol?.trim() || (realPct ?? 0) >= REAL_UTILIZATION_PCT) return null
  return aaveCurveOf(symbol).usagePct
}

/** A fixture Hub asset's figures: Aave's curve priced at Aave's usage. */
export type FixtureHubRates = {
  curve: AaveCurve
  utilizationPct: number
  /** The Hub's drawn rate (APR, percent): what every Spoke drawing it pays before a market's collateral risk. */
  borrowAprPct: number
  supplyApyPct: number
  /** Aave's liquidity fee (percent). */
  reserveFactorPct: number
}

/** The token's Hub figures on a test network while its real usage is under `REAL_UTILIZATION_PCT`; else null. */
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

/**
 * The Hub's utilization (percent) implied by a row's Hub rates, as the chain prices a Hub asset: supply APR =
 * usage × drawn rate × (1 − fee), the APY compounded continuously. A Spoke row carries its own utilization (its share
 * of its draw cap), not its Hub's; these three Hub figures it does carry. 0 when the Hub pays no rate.
 */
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

/**
 * A market's borrow rate (APR, percent) for a debt on a fixture Hub: the Hub's rate × (1 + the market's collateral
 * risk), the risk read off the chain's own two rates (`chainMarketAprPct` ÷ `chainHubAprPct`) when both are given.
 */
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

/** As `fixtureMarketBorrowAprPct`, as an APY (percent), the unit a Loop quotes its borrow cost in. */
export function fixtureMarketBorrowApyPct(...args: Parameters<typeof fixtureMarketBorrowAprPct>): number {
  return aprToApyPct(fixtureMarketBorrowAprPct(...args))
}

/** The rate card of a fixture Hub asset: Aave's curve, its current point at the shown usage and rate. */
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

/** The two tokens of a Borrow pool row: its icons, else its "USDC / WETH" name. */
function pairOf(row: PoolRow): readonly [string | undefined, string | undefined] {
  if (row.visuals && row.visuals.length >= 2) return [row.visuals[0]?.symbol, row.visuals[1]?.symbol]
  const parts = (row.name ?? row.symbol ?? "").split(/[/-]/).map((part) => part.trim())
  return [parts[0], parts[1]]
}

/** A Borrow pool row of services/convex at its pool's fee APR. A Loop pool reads the pair's, as its Loop row does. */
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

/** An Earn market row's (one Hub asset's) fixture figures, or null where the chain's are shown. */
export function lendFixtureRates(row: Pick<ReserveRow, "chainId" | "slug" | "symbol" | "utilizationPct">): FixtureHubRates | null {
  return fixtureHubRates(row.chainId, row.symbol?.trim() || row.slug, row.utilizationPct)
}

/**
 * The debt-weighted collateral risk premium a fixture Hub's borrowers pay, as a share of its drawn rate, by the token
 * lent (Josue, 22 Dec: Aave-like, 10–50% of the rate, on both networks). What borrowers pledge against the token sets
 * it: a stablecoin is borrowed against every kind of pool (stable pairs 10%, blue-chip 25–30%, volatile 30–35%), ETH
 * and BTC mostly against their own correlated pairs (15–20%), a governance token or a stock against volatile ones.
 * The Sepolia Hubs with real debt pay about this (GHO: +0.55% on 2.37%, 23%).
 */
const FIXTURE_PREMIUM_SHARE: Readonly<Record<ReturnType<typeof categorizeMarket>, number>> = {
  forex: 0.2,
  eth: 0.15,
  btc: 0.15,
  utility: 0.4,
  smart: 0.3,
}

/** A fixture Hub's risk premium share of its drawn rate (0.10–0.50). */
export function fixturePremiumShare(symbol: string | undefined): number {
  return FIXTURE_PREMIUM_SHARE[categorizeMarket(symbol)]
}

/**
 * A fixture Hub's deposit rate with its borrowers' risk premiums (B5, 23 Dec: 14 of Sepolia's 16 Earn rows had no green
 * "+X%"): the drawn rate × (1 + the premium share) earned at the Hub's usage less its fee, as the Sandbox ledger prices
 * a Hub (`hubFigures`). `supplyApyPct` is what a deposit earns, premium included; `riskPremiumApyPct` the premium's part.
 */
export function fixtureDepositRates(rates: FixtureHubRates, symbol: string | undefined): {
  supplyApyPct: number
  riskPremiumApyPct: number
} {
  const share = fixturePremiumShare(symbol)
  const supplyApyPct = curveSupplyApyPct(rates.curve, rates.utilizationPct, rates.borrowAprPct * (1 + share))
  return { supplyApyPct, riskPremiumApyPct: Math.max(0, supplyApyPct - rates.supplyApyPct) }
}

/**
 * An Earn market row (one Hub asset) at Aave's usage of its token: borrowed and available split its real deposits, and
 * the borrow rate and supply APY are Aave's curve at that usage, less Aave's fee (the reserve factor the row states).
 * The supply APY carries its borrowers' risk premiums, the green "+X%" every Earn row shows (`fixtureDepositRates`).
 */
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

/**
 * A fixture Earn page's Governance parameters with the reserve factor its APY is priced with (B6, 23 Dec: WETH read
 * "Reserve factor 0%", the chain's, beside a Deposit APY that takes Aave's 15%). Other rows stay the chain's.
 */
export function withFixtureReserveFactor<P extends { id: string; value: string }>(
  parameters: ReadonlyArray<P>,
  rates: FixtureHubRates | null,
): P[] {
  if (!rates) return [...parameters]
  return parameters.map((parameter) =>
    parameter.id === "reserveFactor" ? { ...parameter, value: `${fixedDigits(rates.reserveFactorPct, 2)}%` } : parameter,
  )
}

/**
 * A fixture Earn page's Governance activity with the reserve factor its APY is priced with (B6): the chain's "Reserve
 * factor — 0%" row read beside a Deposit APY that takes Aave's 15%. The row keeps its date and transaction; its
 * Current is the factor used. Other rows stay the chain's.
 */
export function withFixtureReserveFactorChanges<E extends { parameter: string; current: string }>(
  changelog: ReadonlyArray<E>,
  rates: FixtureHubRates | null,
): E[] {
  if (!rates) return [...changelog]
  const used = `${fixedDigits(rates.reserveFactorPct, 2)}%`
  return changelog.map((entry) => (/^\s*reserve factor\s*$/i.test(entry.parameter) ? { ...entry, current: used } : entry))
}

/**
 * A Spoke's debt reserve row's Hub fixture figures, or null where the chain's are shown. Decided on the Hub's usage
 * (`hubUtilizationFromRates`), never the Spoke's own: a USDC Spoke owing 0.7% of its cap draws on a Hub lent 35% out.
 */
export function debtReserveFixtureRates(
  row: Pick<ReserveRow, "chainId" | "slug" | "symbol" | "supplyApyPct" | "borrowAprPct" | "reserveFactorPct">,
): FixtureHubRates | null {
  const symbol = row.symbol?.trim() || row.slug.split(":").pop()
  return fixtureHubRates(row.chainId, symbol, hubUtilizationFromRates(row.borrowAprPct, row.supplyApyPct, row.reserveFactorPct))
}

/**
 * A Spoke's debt reserve row on a fixture Hub: the Hub's rates (`withLendFixture`'s), and less of the Hub's liquidity
 * left to draw. The Spoke's own debt stays real; its utilization stays its owed share of its draw cap.
 */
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

/**
 * A fixture Hub asset's stored supply-APY line (the Earn cards' 24 h sparkline), which the chain drew at ~0% usage:
 * the same slow wave as its utilization chart, ending at the APY its row shows, at the stored line's own times.
 */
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

/** Convex `getQuickStats` ids that carry a figure this module replaces. */
const FIXTURE_STAT_IDS: ReadonlySet<string> = new Set([
  "supplyApy",
  "utilization",
  "available",
  "borrowed",
  "borrowApy",
  "reserveFactor",
])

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
