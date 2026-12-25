import {
  calculateHealthFactorWad,
  calculateMarketCreditMetrics,
  calculateSpokeCreditMetrics,
  collateralInterestEarnedUsd6,
  currentCollateralValueUsd6,
  currentDebtValueUsd6,
  formatFixed,
  totalDebtValueUsd6,
  type BorrowSpokeId,
  type BorrowSystemState,
} from "@/app/lib/borrow-system/model"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import {
  debtBorrowAprPct,
  selectAllAvailableCollateralPools,
  selectBorrowCollateralPools,
  selectInitialBorrowDebts,
  selectWalletBorrowSnapshot,
} from "@/app/lib/borrow-system/selectors"
import { formatUsdExact } from "@/app/lib/borrow-market-rows"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { borrowLimits } from "@/app/lib/borrow-system/borrow-limits"
import type { BorrowSnapshot } from "@/app/dashboard/borrow-hero-state"

function fixedToNumber(value: bigint, decimals: number) {
  return Number.parseFloat(formatFixed(value, decimals))
}

/** The health factor of the wallet's account on this market: the chain's own, else computed from that account alone. */
function accountHealthFactor(state: BorrowSystemState, walletId: string, marketId: string) {
  const liveDebts = state.accounts[walletId]?.debtPositions.filter((debt) => debt.marketId === marketId) ?? []
  const live = liveDebts.find((debt) => debt.accountHealthFactorWad !== undefined)?.accountHealthFactorWad
  if (live !== undefined) return fixedToNumber(live, 18)
  if (liveDebts.length === 0) return Number.POSITIVE_INFINITY
  const metrics = calculateMarketCreditMetrics(state, walletId, marketId)
  return metrics.totalBorrowedUsd6 > 0n ? fixedToNumber(metrics.healthFactorWad, 18) : Number.POSITIVE_INFINITY
}

/**
 * "Available to borrow" on this market's account: what the borrow form's Max fills (`borrowLimits` safe maximum, a
 * health factor of 1.10 within the borrowing power), from the same market-scoped metrics the borrow preview reads, so
 * Portfolio and the form show one number. The asset's market liquidity is the form's own extra cap.
 */
export function availableToBorrowUsd(
  state: BorrowSystemState,
  walletId: string,
  marketId: string,
  /** A wallet LP the borrow's batch pledges first (Home Borrow): its value counts as collateral. */
  pledgeUsd6 = 0n,
): number {
  if (!state.accounts[walletId] || !state.markets[marketId]) return 0
  const metrics = calculateMarketCreditMetrics(state, walletId, marketId)
  const { collateralFactorWad, liquidationThresholdWad } = state.markets[marketId]!.riskConfig
  const wad = 10n ** 18n
  return borrowLimits({
    liquidationValueUsd: fixedToNumber(metrics.liquidationValueUsd6 + (pledgeUsd6 * liquidationThresholdWad) / wad, 6),
    debtUsd: fixedToNumber(metrics.totalBorrowedUsd6, 6),
    borrowPowerUsd: fixedToNumber(metrics.availableCreditUsd6 + (pledgeUsd6 * collateralFactorWad) / wad, 6),
    liquidityUsd: null,
  }).safeUsd
}

export function selectPortfolioSupplyRows(state: BorrowSystemState, walletId: string): SupplyRowContext[] {
  const pools = selectBorrowCollateralPools(state, walletId)
  const debts = selectInitialBorrowDebts(state, walletId)
  const account = state.accounts[walletId]

  // An account that could not be read keeps its row, marked "Price unavailable", instead of vanishing or reading $0.
  const listed = new Set(pools.map((pool) => pool.id))
  const unreadable = (account?.unavailableMarketIds ?? []).filter((id) => !listed.has(id) && state.markets[id])
  const unavailableRows: SupplyRowContext[] = unreadable.length
    ? selectAllAvailableCollateralPools(state, walletId)
        .filter((pool) => unreadable.includes(pool.id))
        .map((pool) => ({
          pool: { ...pool, collateralUsd: 0, ownCollateralUsd: 0, borrowPowerUsd: 0, liquidationUsd: 0 },
          borrowedUsd: 0,
          remainingBorrowPowerUsd: 0,
          liquidationThresholdUsd: 0,
          healthFactor: null,
          pairApr: pool.pairApr,
          feesUsd: 0,
          feesLabel: "—",
          priceUnavailable: true,
        }))
    : []

  const rows = pools.map((pool) => {
    const position = account?.collateralPositions.find((entry) => entry.marketId === pool.id)
    const market = state.markets[pool.id]
    const feesUsd = position && market ? fixedToNumber(collateralInterestEarnedUsd6(position, market), 6) : 0

    const borrowedUsd = debts[pool.id] ?? 0
    const remainingBorrowPowerUsd = availableToBorrowUsd(state, walletId, pool.id)

    return {
      pool,
      borrowedUsd,
      remainingBorrowPowerUsd,
      liquidationThresholdUsd: pool.liquidationUsd,
      healthFactor: accountHealthFactor(state, walletId, pool.id),
      pairApr: pool.pairApr,
      feesUsd,
      feesLabel: formatUsdExact(feesUsd),
    }
  })
  return [...rows, ...unavailableRows]
}

// Health factor for a debt row: the chain's own for the debt's account, else computed from that account (its market)
// alone. Without a market, the debt's Spoke; failing that, the wallet-wide health factor, so a debt row can never
// falsely read ∞ ("safe") while the wallet owes.
function debtHealthFactor(
  state: BorrowSystemState,
  walletId: string,
  position: BorrowSystemState["accounts"][string]["debtPositions"][number],
  walletHealthFactor: number | null,
): number | null {
  if (position.accountHealthFactorWad !== undefined) return fixedToNumber(position.accountHealthFactorWad, 18)
  if (position.marketId && state.markets[position.marketId]) {
    const metrics = calculateMarketCreditMetrics(state, walletId, position.marketId)
    if (metrics.totalBorrowedUsd6 > 0n) return fixedToNumber(metrics.healthFactorWad, 18)
  }
  const spokeId = position.spokeId ?? (position.marketId ? state.markets[position.marketId]?.spokeId : undefined)
  if (spokeId) {
    const healthFactorWad = calculateHealthFactorWad(state, walletId, spokeId)
    if (healthFactorWad != null) return fixedToNumber(healthFactorWad, 18)
  }
  return walletHealthFactor
}

export function selectPortfolioDebtRows(state: BorrowSystemState, walletId: string): DebtRowContext[] {
  const account = state.accounts[walletId]
  if (!account) return []
  // Resolve against the FULL market catalog, not just pledged pools: a debt whose account has since released its
  // collateral must still show while "Total Borrowed" counts it.
  const poolById = new Map(selectAllAvailableCollateralPools(state, walletId).map((pool) => [pool.id, pool]))
  const walletHealthFactor = selectWalletBorrowSnapshot(state, walletId).healthFactor
  const rows: DebtRowContext[] = []

  for (const position of account.debtPositions) {
    if (currentDebtValueUsd6(position) <= 0n) continue
    const pool = position.marketId ? poolById.get(position.marketId) : undefined
    if (!pool) continue
    const borrowedUsd = fixedToNumber(currentDebtValueUsd6(position), 6)
    // Single-source the borrow APR to the current market rate (base × (1 + the market's premium)) via the
    // shared debtBorrowAprPct helper — the SAME source the borrow list and action page use —
    // instead of the stored position rate, so the three surfaces can never disagree (C2).
    const asset = state.assets[position.assetId]
    const borrowApr =
      asset != null
        ? debtBorrowAprPct(
            asset.borrowConfig.baseBorrowAprWad,
            position.marketId ? state.markets[position.marketId] : undefined,
            () =>
              (position.marketId && state.markets[position.marketId]
                ? calculateMarketCreditMetrics(state, walletId, position.marketId)
                : calculateSpokeCreditMetrics(state, walletId, position.spokeId)
              ).riskPremiumWad,
          )
        : fixedToNumber(position.borrowRateWad, 18) * 100
    rows.push({
      id: position.id,
      pool,
      debtAssetId: position.assetId,
      debtAssetSymbol: asset?.symbol ?? "",
      borrowedUsd,
      liquidationThresholdUsd: pool.liquidationUsd,
      healthFactor: debtHealthFactor(state, walletId, position, walletHealthFactor),
      borrowApr,
      // Accrue from this debt's own open time at the rate shown in the row, instead of the engine
      // index (which only advances on read and shares one account clock any action resets). Matches
      // the Interest Owed tile's per-position basis and the Lend counters.
      interestKnown: position.outstandingInterestUsd6 !== null,
      accruedInterestUsd: position.outstandingInterestUsd6 !== undefined
        ? fixedToNumber(position.outstandingInterestUsd6 ?? 0n, 6)
        :
        (borrowedUsd * (borrowApr / 100) * Math.max(0, Date.now() - (position.openedAt ?? Date.now()))) /
        (365 * 24 * 60 * 60 * 1000),
      dailyInterestUsd: (borrowedUsd * (borrowApr / 100)) / 365,
    })
  }

  return rows
}

export function selectBorrowSnapshot(state: BorrowSystemState, walletId: string): BorrowSnapshot {
  const account = state.accounts[walletId]
  if (!account) {
    return {
      approvedUsd: 0,
      liquidationThresholdUsd: 0,
      totalBorrowedUsd: 0,
      totalCollateralUsd: 0,
      averageHealthFactor: null,
      currentLtvPct: 0,
      spokeBreakdown: [],
    }
  }

  const walletSnapshot = selectWalletBorrowSnapshot(state, walletId)
  const totalCollateralUsd = walletSnapshot.totalCollateralUsd
  const totalBorrowedUsd = fixedToNumber(totalDebtValueUsd6(account), 6)
  const liveHealth = account.debtPositions.flatMap((position) =>
    position.accountHealthFactorWad === undefined ? [] : [fixedToNumber(position.accountHealthFactorWad, 18)],
  )
  const ownedSpokes = Array.from(
    new Set(account.collateralPositions.map((position) => state.markets[position.marketId]?.spokeId).filter(Boolean)),
  ) as BorrowSpokeId[]
  const spokeBreakdown = ownedSpokes
    .map((spokeId) => {
      const metrics = calculateSpokeCreditMetrics(state, walletId, spokeId)
      const label = Object.values(state.markets).find((market) => market.spokeId === spokeId)?.display.venue ?? spokeId

      return {
        spokeId,
        label,
        availableCreditUsd: fixedToNumber(metrics.availableCreditUsd6, 6),
        totalBorrowedUsd: fixedToNumber(metrics.totalBorrowedUsd6, 6),
        liquidationBufferUsd: fixedToNumber(metrics.liquidationBufferUsd6 > 0n ? metrics.liquidationBufferUsd6 : 0n, 6),
        healthFactor: metrics.totalBorrowedUsd6 > 0n ? fixedToNumber(metrics.healthFactorWad, 18) : null,
      }
    })
    .sort((left, right) => right.totalBorrowedUsd - left.totalBorrowedUsd)

  return {
    approvedUsd: walletSnapshot.availableCreditUsd,
    liquidationThresholdUsd: walletSnapshot.liquidationValueUsd,
    totalBorrowedUsd,
    totalCollateralUsd,
    averageHealthFactor: liveHealth.length ? Math.min(...liveHealth) : walletSnapshot.healthFactor,
    currentLtvPct: totalCollateralUsd > 0 ? (totalBorrowedUsd / totalCollateralUsd) * 100 : 0,
    spokeBreakdown,
  }
}

/**
 * The summary's health factor: the weakest account's. Each account is liquidated on its own, so a wallet-wide ratio
 * (all liquidation value over all debt) would hide an account close to 1. Null without debt.
 */
export function weakestAccountHealthFactor(
  rows: ReadonlyArray<{ borrowedUsd: number; healthFactor: number | null }>,
): number | null {
  const owing = rows.filter((row) => row.borrowedUsd > 0 && row.healthFactor != null && !Number.isNaN(row.healthFactor))
  return owing.length ? Math.min(...owing.map((row) => row.healthFactor as number)) : null
}

/**
 * Collateral and liquidation value over the debt rows, each account counted once (an account with two debts has two
 * rows that carry the same account figures).
 */
export function accountSummaryTotals(
  rows: ReadonlyArray<{ pool: { id: string; collateralUsd: number }; liquidationThresholdUsd: number }>,
): { collateralUsd: number; liquidationValueUsd: number } {
  const accounts = new Map(rows.map((row) => [row.pool.id, row]))
  let collateralUsd = 0
  let liquidationValueUsd = 0
  for (const row of accounts.values()) {
    collateralUsd += row.pool.collateralUsd
    liquidationValueUsd += row.liquidationThresholdUsd
  }
  return { collateralUsd, liquidationValueUsd }
}

/**
 * The account's liquidation threshold as a percent of its collateral: the positions' liquidation
 * value over their collateral value. Undefined without collateral.
 */
export function accountLiquidationThresholdPct(liquidationValueUsd: number, collateralUsd: number): number | undefined {
  return collateralUsd > 0 ? (liquidationValueUsd / collateralUsd) * 100 : undefined
}

/**
 * What the wallet's account on a market earns and pays in a year, and the rates one more dollar of its LP or of
 * `assetId`'s debt adds: the pool's fee APY and the debt's rate, both as Portfolio's rows read them.
 */
export function positionYield(
  state: BorrowSystemState,
  walletId: string,
  marketId: string,
  assetId?: string | null,
): { earnsUsd: number; costsUsd: number; collateralApy: number; debtRate: number } {
  const market = state.markets[marketId]
  const account = state.accounts[walletId]
  const collateralApy = market ? fixedToNumber(market.snapshot.feeApyWad, 18) : 0
  const rateOf = (id: string) => {
    const asset = state.assets[id]
    if (!asset) return 0
    // As an APY, the rate the review and Portfolio quote: charged at its APR, the position's net rate read too high.
    return (
      aprToApyPct(
        debtBorrowAprPct(asset.borrowConfig.baseBorrowAprWad, market, () =>
          market && account ? calculateMarketCreditMetrics(state, walletId, marketId).riskPremiumWad : 0n,
        ),
      ) / 100
    )
  }
  const collateralUsd = market
    ? (account?.collateralPositions ?? [])
        .filter((position) => position.marketId === marketId && position.collateralEnabled)
        .reduce((sum, position) => sum + fixedToNumber(currentCollateralValueUsd6(position, market), 6), 0)
    : 0
  const costsUsd = (account?.debtPositions ?? [])
    .filter((position) => position.marketId === marketId)
    .reduce((sum, position) => sum + fixedToNumber(currentDebtValueUsd6(position), 6) * rateOf(position.assetId), 0)
  return { earnsUsd: collateralUsd * collateralApy, costsUsd, collateralApy, debtRate: assetId ? rateOf(assetId) : 0 }
}
