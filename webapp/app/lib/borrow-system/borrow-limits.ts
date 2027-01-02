import type { TransactionMetricsSnapshot } from "./contracts"

/** Aave V4 has one collateral factor for both the borrow limit and liquidation, so the borrowing power (collateral × collateral factor − debt) ends exactly at a health factor of 1.00: a Max there leaves the position liquidatable at the next price tick. */
export const SAFE_BORROW_HEALTH_FACTOR = 1.1

/** Half a cent: a Max that rounds up by a fraction of a cent stays within its limit. */
const SLACK_USD = 0.005

/** Max LTV, the borrow limit every table, form and Loop ruler stops at: the collateral factor, or the liquidation threshold over 1.10 where that is lower. Percent or fraction in, the same unit out. */
export function maxBorrowLtv(collateralFactor: number, liquidationThreshold = collateralFactor): number {
  if (!(Number.isFinite(collateralFactor) && collateralFactor > 0)) return 0
  const threshold = Number.isFinite(liquidationThreshold) && liquidationThreshold > 0 ? liquidationThreshold : collateralFactor
  return Math.min(collateralFactor, threshold / SAFE_BORROW_HEALTH_FACTOR)
}

export type BorrowLimits = {
  /** USD: Max and "Maximum safe borrow": a health factor of 1.10, the borrowing power and the asset's liquidity. */
  safeUsd: number
  /** USD: the borrowing power (a health factor of 1.00) and the asset's liquidity, before the 1.10 margin. */
  maxUsd: number
  limitedBy: "health" | "borrowPower" | "liquidity"
}

export type BorrowRiskZone = "safe" | "blocked"

const usd6 = (value: bigint) => Number(value) / 1_000_000

/** The account's liquidation value in USD (collateral × collateral factor in Aave V4; the health factor's numerator): the Spoke's own figure when the preview carries it, else the health factor × the debt, else the collateral × the market's liquidation threshold, else the borrowing capacity. */
export function liquidationValueUsd(
  before: Partial<TransactionMetricsSnapshot>,
  liquidationThresholdPct?: number,
): number | null {
  if (before.liquidationValueUsd6 != null) return usd6(before.liquidationValueUsd6)
  const debt = before.totalBorrowedUsd6 ?? 0n
  if (debt > 0n && before.healthFactorWad != null) return (Number(before.healthFactorWad) / 1e18) * usd6(debt)
  if (before.collateralValueUsd6 != null && liquidationThresholdPct != null && liquidationThresholdPct > 0) {
    return (usd6(before.collateralValueUsd6) * liquidationThresholdPct) / 100
  }
  return before.borrowCapacityUsd6 != null ? usd6(before.borrowCapacityUsd6) : null
}

/**
 * The limits of a borrow from the account as it is now: its liquidation value (null: unknown, so only the borrowing
 * power and the liquidity limit it), its debt, the borrowing power it has left and the asset's available liquidity
 * (null: unknown). With its collateral's value, Max stops at the Max LTV the tables show (rounded down, as
 * `shownMaxLtvPct`): 81% of the collateral, never the 81.82% a health factor of 1.10 would reach past "Max LTV 81%".
 */
export function borrowLimits(input: {
  liquidationValueUsd: number | null
  debtUsd: number
  borrowPowerUsd: number
  liquidityUsd: number | null
  collateralUsd?: number
}): BorrowLimits {
  const power = Math.max(0, input.borrowPowerUsd)
  const liquidity = input.liquidityUsd == null ? Number.POSITIVE_INFINITY : Math.max(0, input.liquidityUsd)
  const maxUsd = Math.min(power, liquidity)
  const collateral = input.collateralUsd
  const exactHealth =
    input.liquidationValueUsd == null
      ? Number.POSITIVE_INFINITY
      : Math.max(0, input.liquidationValueUsd / SAFE_BORROW_HEALTH_FACTOR - input.debtUsd)
  const shownLtvPct =
    input.liquidationValueUsd != null && collateral != null && Number.isFinite(collateral) && collateral > 0
      ? Math.floor(
          (Math.min(input.liquidationValueUsd / SAFE_BORROW_HEALTH_FACTOR, input.borrowPowerUsd + input.debtUsd) / collateral) * 100 + 1e-6,
        )
      : null
  const health = shownLtvPct == null ? exactHealth : Math.min(exactHealth, Math.max(0, (collateral! * shownLtvPct) / 100 - input.debtUsd))
  const limitedBy = health < maxUsd ? "health" : liquidity < power ? "liquidity" : "borrowPower"
  return { safeUsd: Math.min(maxUsd, health), maxUsd, limitedBy }
}

/** Max is the limit: any amount past the safe maximum is refused. */
export function borrowRiskZone(amountUsd: number, limits: Pick<BorrowLimits, "safeUsd">): BorrowRiskZone {
  return amountUsd > limits.safeUsd + SLACK_USD ? "blocked" : "safe"
}
