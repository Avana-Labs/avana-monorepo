import { calculateCreditMetrics, clampNetApyWad, usd6ToNumber } from "@/app/lib/borrow-system/model"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import { lendNetApyPct } from "@/app/lib/lend-system/read-model"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import type { BorrowSnapshot } from "@/app/dashboard/borrow-hero-state"
import type { PortfolioLendTabData } from "@/app/lib/data/providers/portfolio"

type DashboardOverviewMetrics = {
  netValueUsd: number
  totalBorrowedUsd: number
  liquidationBufferUsd: number
  riskPremiumPct: number
}

type DashboardPerformanceMetrics = {
  poolCollateralUsd: number
  netApyPct: number
  interestEarnedUsd: number
  interestOwedUsd: number
}

type DashboardTabMetrics = {
  overview: DashboardOverviewMetrics
  performance: DashboardPerformanceMetrics
}

/** Canonical wallet-level Borrow Balance snapshot. */
export type BorrowBalanceMetrics = {
  netValueUsd: number
  collateralValueUsd: number
  totalBorrowedUsd: number
  availableToBorrowUsd: number
  healthFactor: number | null
  liquidationBufferUsd: number | null
  netApyPct: number
  interestOwedUsd: number
  interestKnown?: boolean
  /**
   * Debt interest accruing per year (Σ debt × borrow APY) plus the snapshot moment
   * `interestOwedUsd` is accrued to — together they drive the live Interest Owed counter, which
   * ticks up from the current amount. Optional: the snapshot/loading fallback omits them and the
   * figure stays static.
   */
  interestOwedPerYearUsd?: number
  accrualSinceMs?: number
}

const WAD = 10n ** 18n
const YEAR_MS = 365 * 24 * 60 * 60 * 1000

function wadToPct(value: bigint) {
  return (Number(value) / Number(WAD)) * 100
}

function wadToNumber(value: bigint) {
  return Number(value) / Number(WAD)
}

/**
 * Snapshot-path Net APY: (Σ collateral×pairApr − Σ debt×borrowApr) / equity.
 * Never arithmetic-averages position APYs — that misstates multi-position wallets.
 */
export function estimateBorrowNetApyPctFromRows(
  totalCollateralUsd: number,
  totalBorrowedUsd: number,
  collateralPositions: SupplyRowContext[],
  debtPositions: DebtRowContext[],
): number {
  const equityUsd = totalCollateralUsd - totalBorrowedUsd
  if (equityUsd <= 0) return 0
  const annualYieldUsd = collateralPositions.reduce((sum, row) => sum + row.pool.collateralUsd * (row.pairApr / 100), 0)
  const annualCostUsd = debtPositions.reduce((sum, row) => sum + row.borrowedUsd * (row.borrowApr / 100), 0)
  return ((annualYieldUsd - annualCostUsd) / equityUsd) * 100
}

export function buildBorrowDashboardMetricsFromSnapshot(
  snapshot: BorrowSnapshot,
  collateralPositions: SupplyRowContext[] = [],
  debtPositions: DebtRowContext[] = [],
): DashboardTabMetrics {
  const totalCollateralUsd = snapshot.totalCollateralUsd
  const totalBorrowedUsd = snapshot.totalBorrowedUsd
  const interestEarnedUsd = collateralPositions.reduce((sum, row) => sum + row.feesUsd, 0)
  const interestOwedUsd = debtPositions.reduce((sum, row) => sum + row.accruedInterestUsd, 0)
  const netApyPct = estimateBorrowNetApyPctFromRows(
    totalCollateralUsd,
    totalBorrowedUsd,
    collateralPositions,
    debtPositions,
  )

  return {
    overview: {
      netValueUsd: totalCollateralUsd - totalBorrowedUsd,
      totalBorrowedUsd,
      liquidationBufferUsd: Math.max(0, snapshot.liquidationThresholdUsd - totalBorrowedUsd),
      riskPremiumPct: 0,
    },
    performance: {
      poolCollateralUsd: totalCollateralUsd,
      netApyPct,
      interestEarnedUsd,
      interestOwedUsd,
    },
  }
}

/**
 * Single aggregation pass over the credit engine for the wallet's Borrow Balance.
 * Available to Borrow uses collateral-factor credit limit − debt (protocol capacity),
 * never a liquidation-threshold heuristic. Health Factor is wallet-wide
 * liquidationValue / totalBorrowed (null when debt-free).
 */
export function buildBorrowBalanceMetrics(
  state: BorrowSystemState,
  walletId: string,
  now: number = Date.now(),
): BorrowBalanceMetrics {
  const accrued = state
  const metrics = calculateCreditMetrics(accrued, walletId)
  const netPositionValueUsd6 = metrics.poolCollateralValueUsd6 - metrics.totalBorrowedUsd6
  const rawNetApyWad =
    netPositionValueUsd6 > 0n
      ? ((metrics.annualYieldEarnedUsd6 - metrics.annualBorrowCostUsd6) * WAD) / netPositionValueUsd6
      : 0n

  // Interest Owed as a per-position display, accrued from each debt's own `openedAt`, NOT the
  // engine index. The index only advances while the app
  // computes on read and shares one account clock, so any action reset every loan's interest to ~0.
  // Debt × its borrow rate × (now − openedAt). The engine's index-based debt VALUE (health factor,
  // borrow power) is deliberately left untouched — this is the display/ticker figure only.
  const debtPositions = accrued.accounts[walletId]?.debtPositions ?? []
  let interestOwedUsd = 0
  let interestOwedPerYearUsd = 0
  const liveHealth = debtPositions.flatMap((debt) => debt.accountHealthFactorWad === undefined ? [] : [wadToNumber(debt.accountHealthFactorWad)])
  for (const debt of debtPositions) {
    if (debt.outstandingInterestUsd6 !== undefined) {
      interestOwedUsd += usd6ToNumber(debt.outstandingInterestUsd6 ?? 0n)
      continue
    }
    const principalUsd = usd6ToNumber(debt.principalBorrowedUsd6)
    const ratePerYear = Number(debt.borrowRateWad) / Number(WAD)
    const perYearUsd = principalUsd * ratePerYear
    interestOwedPerYearUsd += perYearUsd
    interestOwedUsd += perYearUsd * (Math.max(0, now - (debt.openedAt ?? now)) / YEAR_MS)
  }

  return {
    // Borrow Balance is protocol-position equity. The account's liquid wallet balance
    // is shown separately on the dashboard and must not be counted again here.
    netValueUsd: usd6ToNumber(netPositionValueUsd6),
    collateralValueUsd: usd6ToNumber(metrics.poolCollateralValueUsd6),
    totalBorrowedUsd: usd6ToNumber(metrics.totalBorrowedUsd6),
    availableToBorrowUsd: usd6ToNumber(metrics.availableCreditUsd6),
    healthFactor: liveHealth.length ? Math.min(...liveHealth) : metrics.totalBorrowedUsd6 > 0n ? wadToNumber(metrics.healthFactorWad) : null,
    liquidationBufferUsd:
      metrics.totalBorrowedUsd6 > 0n
        ? usd6ToNumber(metrics.liquidationBufferUsd6 > 0n ? metrics.liquidationBufferUsd6 : 0n)
        : null,
    netApyPct: wadToPct(clampNetApyWad(rawNetApyWad)),
    interestOwedUsd,
    interestKnown: debtPositions.every((debt) => debt.outstandingInterestUsd6 !== null),
    // Live Interest Owed ticks up from `interestOwedUsd` (accrued to `now`) at this per-year rate.
    interestOwedPerYearUsd,
    accrualSinceMs: now,
  }
}

export function buildLendDashboardMetrics(data: PortfolioLendTabData) {
  const balance = buildLendBalanceMetrics(data)
  const investments = data.investments ?? []
  const rewardsEarnedUsd = investments.reduce((sum, item) => sum + (item.rewardsEarnedUsd ?? 0), 0)
  const claimableRewardsUsd = data.rewardsSummary?.claimableUsd ?? 0

  return {
    totalSuppliedUsd: balance.totalSuppliedUsd,
    netApyPct: balance.netApyPct,
    interestEarnedUsd: balance.interestEarnedUsd,
    rewardsEarnedUsd,
    claimableRewardsUsd,
  }
}

/** Canonical wallet-level Lend Balance snapshot (8 growth-focused metrics). */
export type LendBalanceMetrics = {
  totalSuppliedUsd: number
  netApyPct: number
  interestEarnedUsd: number
  interestKnown?: boolean
  /** Interest earned ÷ principal supplied, as a percent. */
  yieldGeneratedPct: number
  projectedEarnings1dUsd: number
  projectedEarnings30dUsd: number
  projectedEarnings90dUsd: number
  projectedEarnings6mUsd: number
  /**
   * When supply started (earliest supply tx), for the real-time Interest Earned / Yield
   * Generated counters to accrue from. `null` when there is no supply history to anchor on.
   */
  accrualSinceMs: number | null
}

const LEND_PROJECTION_HORIZONS_DAYS = {
  d1: 1,
  d30: 30,
  d90: 90,
  /** Half-year using 182.5 days so 6M ≈ half of a 365-day year. */
  m6: 182.5,
} as const

/**
 * Simple forward earnings for one position — matches lend-engine / Ask AI accrual
 * (linear in time), not compound (1+apy)^(t/365).
 */
export function projectLendSimpleEarningsUsd(suppliedUsd: number, apyPct: number, days: number): number {
  if (!(suppliedUsd > 0) || !Number.isFinite(apyPct) || !(days > 0)) return 0
  return suppliedUsd * (apyPct / 100) * (days / 365)
}

/**
 * Portfolio projected earnings: Σ per-position simple projections.
 * Equivalent to TotalSupplied × NetAPY × (days/365) when Net APY is supplied-weighted.
 */
export function projectLendPortfolioEarningsUsd(
  investments: ReadonlyArray<{ suppliedUsd: number; apyPct: number }>,
  days: number,
): number {
  return investments.reduce((sum, item) => sum + projectLendSimpleEarningsUsd(item.suppliedUsd, item.apyPct, days), 0)
}

/**
 * Yield Generated = Interest Earned / Principal Supplied.
 * Principal prefers engine principalUsd (deposits − withdrawn principal), not current
 * Total Supplied (which already includes accrued interest).
 */
export function lendYieldGeneratedPct(
  interestEarnedUsd: number,
  investments: ReadonlyArray<{ suppliedUsd: number; principalUsd?: number; interestUsd?: number; earnedUsd?: number }>,
): number {
  const principalUsd = investments.reduce((sum, item) => {
    if (item.principalUsd != null && Number.isFinite(item.principalUsd)) {
      return sum + Math.max(0, item.principalUsd)
    }
    const interest = item.interestUsd ?? Math.max(0, (item.earnedUsd ?? 0) - 0)
    return sum + Math.max(0, item.suppliedUsd - interest)
  }, 0)
  if (!(principalUsd > 0) || !Number.isFinite(interestEarnedUsd)) return 0
  return (interestEarnedUsd / principalUsd) * 100
}

/**
 * Single aggregation pass for the Lend Balance dashboard.
 * Rewards remain available via buildLendDashboardMetrics for Claim UI — not on these cards.
 */
export function buildLendBalanceMetrics(data: PortfolioLendTabData): LendBalanceMetrics {
  const investments = data.investments ?? []
  const totalSuppliedUsd = investments.reduce((sum, item) => sum + item.suppliedUsd, 0)
  const netApyPct = lendNetApyPct(investments)
  const interestEarnedUsd = investments.reduce(
    (sum, item) => sum + (item.interestUsd ?? item.earnedUsd - (item.rewardsEarnedUsd ?? 0)),
    0,
  )
  const yieldGeneratedPct = lendYieldGeneratedPct(interestEarnedUsd, investments)

  // Anchor the live counters at the earliest supply so interest accrues from when funds were
  // actually supplied (not from page load, which would start every counter at $0).
  const supplyStartMs = (data.history ?? [])
    .filter((row) => row.kind === "supply")
    .map((row) => Date.parse(row.at))
    .filter((ms) => Number.isFinite(ms) && ms > 0)
  const accrualSinceMs = supplyStartMs.length > 0 ? Math.min(...supplyStartMs) : null

  return {
    totalSuppliedUsd,
    netApyPct,
    interestEarnedUsd,
    ...(investments.some((item) => item.interestKnown === false) ? { interestKnown: false } : {}),
    yieldGeneratedPct,
    projectedEarnings1dUsd: projectLendPortfolioEarningsUsd(investments, LEND_PROJECTION_HORIZONS_DAYS.d1),
    projectedEarnings30dUsd: projectLendPortfolioEarningsUsd(investments, LEND_PROJECTION_HORIZONS_DAYS.d30),
    projectedEarnings90dUsd: projectLendPortfolioEarningsUsd(investments, LEND_PROJECTION_HORIZONS_DAYS.d90),
    projectedEarnings6mUsd: projectLendPortfolioEarningsUsd(investments, LEND_PROJECTION_HORIZONS_DAYS.m6),
    accrualSinceMs,
  }
}

/**
 * Deposits at today's token price, the one value every surface shows for them. The session's own `suppliedUsd` keeps
 * the price of its last read, which left net value $2,280 under the Supplied figure beside it.
 */
export function repriceLendInvestments<T extends PortfolioLendTabData>(
  data: T,
  priceFor: (symbol: string) => number | undefined,
): T {
  return {
    ...data,
    investments: data.investments.map((investment) => {
      const price = priceFor(investment.symbol)
      return price !== undefined ? { ...investment, suppliedUsd: investment.balance * price } : investment
    }),
  }
}

/** One active loop, as the Loop Balance and the My Loops table read it. */
export type LoopBalanceRow = {
  /** Groups NFTs of one account: they all report the account's debt and health factor. */
  accountKey: string
  collateralValueUsd: number
  debtValueUsd: number
  /** Account health factor; null without debt. */
  healthFactor: number | null
  /** Net APY at the loop's own leverage (percent). */
  netApyPct: number
  /** When the loop was opened (ms); absent where the chain read does not record it. */
  openedAtMs?: number
}

/** Wallet-level Loop Balance across every active loop (8 product metrics). */
export type LoopBalanceMetrics = {
  netValueUsd: number
  /** Gross exposure: Σ collateral of the loops. */
  positionValueUsd: number
  totalBorrowedUsd: number
  /** Position value ÷ net value; 1 when only equity, 0 without loops. */
  leverageX: number
  /** Equity-weighted net APY (percent); 0 without equity. */
  netApyPct: number
  /** Combined health factor: Σ liquidation value ÷ Σ debt; null without debt. */
  healthFactor: number | null
  /** The lowest health factor across the loops (the one liquidated first); null without debt. */
  lowestHealthFactor: number | null
  /** Σ liquidation value − Σ debt, never below 0. */
  liquidationBufferUsd: number
  /**
   * Net carry earned so far (Σ equity × net APY × time since opened), its yearly rate and the moment it is accrued
   * to, for the live Interest Earned counter. Null when a loop's opening time is unknown.
   */
  interestEarnedUsd: number | null
  interestPerYearUsd: number
  accrualSinceMs: number
}

function accountTotals(rows: readonly LoopBalanceRow[]) {
  // NFTs pledged in one account share its debt and health factor, so each account is counted once.
  const accounts = new Map<string, { debtValueUsd: number; healthFactor: number | null }>()
  for (const row of rows) {
    const previous = accounts.get(row.accountKey)
    if (!previous || row.debtValueUsd > previous.debtValueUsd) {
      accounts.set(row.accountKey, { debtValueUsd: row.debtValueUsd, healthFactor: row.healthFactor })
    }
  }
  return [...accounts.values()]
}

/**
 * Single aggregation pass for the Loop Balance.
 * Position Value = gross loop collateral; Leverage = Position Value / Net Value (1× when equity ≤ 0).
 * Health Factor = combined liquidation value / debt (each account's health factor × its debt), not the min or
 * average of the position health factors; the lowest one is reported apart for Lowest Position Health.
 */
export function buildLoopBalanceMetrics(rows: readonly LoopBalanceRow[], now: number = Date.now()): LoopBalanceMetrics {
  const positionValueUsd = rows.reduce((sum, row) => sum + row.collateralValueUsd, 0)
  const accounts = accountTotals(rows)
  const totalBorrowedUsd = accounts.reduce((sum, account) => sum + account.debtValueUsd, 0)
  const netValueUsd = positionValueUsd - totalBorrowedUsd
  const indebted = accounts.filter((account) => account.debtValueUsd > 0 && account.healthFactor != null)
  const liquidationValueUsd = indebted.reduce(
    (sum, account) => sum + account.debtValueUsd * (account.healthFactor as number),
    0,
  )
  const indebtedDebtUsd = indebted.reduce((sum, account) => sum + account.debtValueUsd, 0)
  const healthFactor = totalBorrowedUsd > 0 && indebtedDebtUsd > 0 ? liquidationValueUsd / indebtedDebtUsd : null
  const lowestHealthFactor = indebted.length > 0 ? Math.min(...indebted.map((account) => account.healthFactor as number)) : null

  const equities = rows.map((row) => Math.max(0, row.collateralValueUsd - row.debtValueUsd))
  const equityTotal = equities.reduce((sum, value) => sum + value, 0)
  const interestPerYearUsd = rows.reduce((sum, row, index) => sum + equities[index] * (row.netApyPct / 100), 0)
  const carryKnown = rows.every((row) => row.openedAtMs != null)
  const interestEarnedUsd = carryKnown
    ? rows.reduce(
        (sum, row, index) =>
          sum + equities[index] * (row.netApyPct / 100) * (Math.max(0, now - (row.openedAtMs ?? now)) / YEAR_MS),
        0,
      )
    : null

  return {
    netValueUsd,
    positionValueUsd,
    totalBorrowedUsd,
    leverageX: netValueUsd > 0 ? positionValueUsd / netValueUsd : rows.length > 0 ? 1 : 0,
    netApyPct: equityTotal > 0 ? (interestPerYearUsd / equityTotal) * 100 : 0,
    healthFactor,
    lowestHealthFactor,
    liquidationBufferUsd: healthFactor == null ? 0 : Math.max(0, liquidationValueUsd - indebtedDebtUsd),
    interestEarnedUsd,
    interestPerYearUsd,
    accrualSinceMs: now,
  }
}

/** One loop's Net APY plus the terms that drive its live carry counter (null when its opening time is unknown). */
export type LoopPositionLiveApy = {
  netApyPct: number
  carry: { ratePerYearUsd: number; baseUsd: number; accrualSinceMs: number } | null
}

/**
 * Per-loop Net APY and live carry, from the same rows as the Loop Balance so a row of My Loops never disagrees with
 * the headline. `baseUsd` is the carry accrued to `accrualSinceMs` (now); the row's counter ticks up from there.
 */
export function buildLoopPositionLiveApy(
  row: Pick<LoopBalanceRow, "collateralValueUsd" | "debtValueUsd" | "netApyPct" | "openedAtMs">,
  now: number = Date.now(),
): LoopPositionLiveApy {
  const equityUsd = Math.max(0, row.collateralValueUsd - row.debtValueUsd)
  const ratePerYearUsd = equityUsd * (row.netApyPct / 100)
  return {
    netApyPct: row.netApyPct,
    carry:
      row.openedAtMs == null
        ? null
        : {
            ratePerYearUsd,
            baseUsd: ratePerYearUsd * (Math.max(0, now - row.openedAtMs) / YEAR_MS),
            accrualSinceMs: now,
          },
  }
}
