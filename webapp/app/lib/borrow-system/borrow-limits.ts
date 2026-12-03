import type { TransactionMetricsSnapshot } from "./contracts"

/**
 * How far a borrow may go (F-055, Josue 2 Dec 2026). Aave V4 has one collateral factor for both the borrow limit and
 * liquidation, so the borrowing power (collateral × collateral factor − debt) ends exactly at a health factor of 1.00:
 * a Max there leaves the position liquidatable at the next price tick. Max and "Maximum safe borrow" stop at a health
 * factor of 1.10. Between 1.10 and 1.00 a borrow needs the liquidation-risk acknowledgement; past 1.00 it is blocked.
 */
export const SAFE_BORROW_HEALTH_FACTOR = 1.1

/** Half a cent: a Max that rounds up by a fraction of a cent stays within its limit. */
const SLACK_USD = 0.005

/** The checkbox a borrow past the safe maximum needs at Review. */
export const BORROW_RISK_ACKNOWLEDGEMENT =
  "I understand this borrow takes my health factor below 1.10 and puts my position at risk of liquidation."

export type BorrowLimits = {
  /** USD: Max and "Maximum safe borrow": a health factor of 1.10, the borrowing power and the asset's liquidity. */
  safeUsd: number
  /** USD: the most a borrow can take: a health factor of 1.00 (the borrowing power) and the asset's liquidity. */
  maxUsd: number
  /** What sets `safeUsd`. */
  limitedBy: "health" | "borrowPower" | "liquidity"
}

export type BorrowRiskZone = "safe" | "acknowledge" | "blocked"

const usd6 = (value: bigint) => Number(value) / 1_000_000

/**
 * The account's liquidation value in USD (collateral × collateral factor in Aave V4; the health factor's numerator):
 * the Spoke's own figure when the preview carries it, else the health factor × the debt, else the collateral × the
 * market's liquidation threshold, else the borrowing capacity. Null when the snapshot has none of these.
 */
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
 * (null: unknown).
 */
export function borrowLimits(input: {
  liquidationValueUsd: number | null
  debtUsd: number
  borrowPowerUsd: number
  liquidityUsd: number | null
}): BorrowLimits {
  const power = Math.max(0, input.borrowPowerUsd)
  const liquidity = input.liquidityUsd == null ? Number.POSITIVE_INFINITY : Math.max(0, input.liquidityUsd)
  const maxUsd = Math.min(power, liquidity)
  const health =
    input.liquidationValueUsd == null
      ? Number.POSITIVE_INFINITY
      : Math.max(0, input.liquidationValueUsd / SAFE_BORROW_HEALTH_FACTOR - input.debtUsd)
  const limitedBy = health < maxUsd ? "health" : liquidity < power ? "liquidity" : "borrowPower"
  return { safeUsd: Math.min(maxUsd, health), maxUsd, limitedBy }
}

/** Safe up to the safe maximum; past it, up to the maximum, only with the acknowledgement; blocked beyond. */
export function borrowRiskZone(amountUsd: number, limits: Pick<BorrowLimits, "safeUsd" | "maxUsd">): BorrowRiskZone {
  if (amountUsd > limits.maxUsd + SLACK_USD) return "blocked"
  if (amountUsd > limits.safeUsd + SLACK_USD) return "acknowledge"
  return "safe"
}
