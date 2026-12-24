import { borrowLimits } from "@/app/lib/borrow-system/borrow-limits"
import type { LoopMarket } from "@/app/lib/loop-system/types"

/**
 * The figures of one LP account's open card (Borrow and Loop): what it may borrow, how much of that its debt uses, and
 * where the debt sits on the bar that runs from 0 to the liquidation threshold. Every figure comes from the account's
 * collateral, its debt and its market's collateral factor and liquidation threshold; a missing factor leaves the
 * figures that need it null, never a guess.
 */
export type LpAccountFigures = {
  /** Collateral × collateral factor: the most the account may owe. */
  borrowLimitUsd: number | null
  /** The borrow limit less the debt, never below 0: the row's "$X available". */
  availableUsd: number | null
  /** Debt over the borrow limit, percent: the Used tag. */
  usedPct: number | null
  /** Debt over collateral, percent: the bar's legend. */
  debtPctOfCollateral: number | null
  /** The bar's fill: debt over collateral as a share of the 0 → liquidation threshold scale, percent (0..100). */
  barFillPct: number | null
  /** The bar's tick: the collateral factor as a share of the same scale, percent (0..100). */
  tickPct: number | null
}

const finitePositive = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value > 0

const clampPct = (value: number) => Math.min(100, Math.max(0, value))

export function lpAccountFigures({
  collateralUsd,
  debtUsd,
  collateralFactorPct,
  liquidationThresholdPct,
}: {
  collateralUsd: number
  debtUsd: number
  collateralFactorPct: number | null | undefined
  liquidationThresholdPct: number | null | undefined
}): LpAccountFigures {
  const debt = Math.max(0, debtUsd)
  const cf = finitePositive(collateralFactorPct) ? collateralFactorPct : null
  const lt = finitePositive(liquidationThresholdPct) ? liquidationThresholdPct : null
  const hasCollateral = finitePositive(collateralUsd)
  const borrowLimitUsd = cf != null && hasCollateral ? (collateralUsd * cf) / 100 : null
  const debtPctOfCollateral = hasCollateral ? (debt / collateralUsd) * 100 : null
  return {
    borrowLimitUsd,
    // The safe maximum, as the Borrow form's Max and Remove name it (`borrowLimits`): 2,892.59, not the full 3,181.
    availableUsd:
      borrowLimitUsd == null
        ? null
        : borrowLimits({ liquidationValueUsd: lt == null ? null : (collateralUsd * lt) / 100, debtUsd: debt, borrowPowerUsd: borrowLimitUsd - debt, liquidityUsd: null }).safeUsd,
    usedPct: borrowLimitUsd ? (debt / borrowLimitUsd) * 100 : null,
    debtPctOfCollateral,
    barFillPct: lt != null && debtPctOfCollateral != null ? clampPct((debtPctOfCollateral / lt) * 100) : null,
    tickPct: lt != null && cf != null ? clampPct((cf / lt) * 100) : null,
  }
}

/** How much of its borrow limit a debt uses, as the health bands name their levels (the Used tag's and bar's colour). */
export type UsageLevel = "safe" | "moderate" | "watch" | "danger"

export function usageLevel(usedPct: number | null | undefined): UsageLevel {
  if (usedPct == null || !Number.isFinite(usedPct) || usedPct < 30) return "safe"
  if (usedPct < 60) return "moderate"
  if (usedPct < 85) return "watch"
  return "danger"
}

/** Several debts' borrow APR, weighted by their size (percent); null without debt. */
export function weightedBorrowAprPct(debts: ReadonlyArray<{ usd: number; aprPct: number }>): number | null {
  let weight = 0
  let weighted = 0
  for (const debt of debts) {
    if (!(debt.usd > 0) || !Number.isFinite(debt.aprPct)) continue
    weight += debt.usd
    weighted += debt.usd * debt.aprPct
  }
  return weight > 0 ? weighted / weight : null
}

/**
 * A year of the account's cash flow at today's rates: the fees its collateral earns, the interest its debt pays, and
 * the net of the two over `baseUsd` (the collateral on Borrow, the deposit on Loop), percent.
 */
export function yearlyCashflow({
  collateralUsd,
  debtUsd,
  feeAprPct,
  borrowAprPct,
  baseUsd,
}: {
  collateralUsd: number
  debtUsd: number
  feeAprPct: number
  borrowAprPct: number | null
  baseUsd: number
}): { earnUsd: number; payUsd: number; netPct: number | null } {
  const earnUsd = (Math.max(0, collateralUsd) * feeAprPct) / 100
  const payUsd = debtUsd > 0 && borrowAprPct != null ? (debtUsd * borrowAprPct) / 100 : 0
  return { earnUsd, payUsd, netPct: baseUsd > 0 ? ((earnUsd - payUsd) / baseUsd) * 100 : null }
}

/** A Loop market's kind for its row's second line: "Stable loop", "Blue-chip loop", "Smart loop", or "Loop". */
export function loopKindKey(market: Pick<LoopMarket, "category">): string {
  if (market.category === "stable") return "Stable loop"
  if (market.category === "blue-chip") return "Blue-chip loop"
  if (market.category === "smart") return "Smart loop"
  return "Loop"
}
