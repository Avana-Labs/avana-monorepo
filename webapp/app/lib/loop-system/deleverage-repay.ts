import { maxFillAmount } from "@/app/lib/action-system/amount-input"

type PositionValues = { collateralValueUsd: number; debtValueUsd: number }

/**
 * Deleverage takes the debt to repay; the engine takes a target leverage. A deleverage removes liquidity and repays
 * the debt with it, so the equity (collateral − debt) holds: repaying R USD leaves collateral C − R and debt D − R,
 * a leverage of (C − R) / (C − D). The quote then states what the chain actually repays.
 *
 * The target for repaying `repayUsd` (capped at the debt; repaying all of it reaches 1x). Null without a position
 * that has debt and equity, or without a positive amount.
 */
export function deleverageTargetForRepayUsd(position: PositionValues, repayUsd: number): number | null {
  const collateral = position.collateralValueUsd
  const debt = position.debtValueUsd
  const equity = collateral - debt
  if (!(collateral > 0) || !(debt > 0) || !(equity > 0) || !(repayUsd > 0)) return null
  const repaid = Math.min(repayUsd, debt)
  return Math.max(1, (collateral - repaid) / equity)
}

/** The debt (USD) repaid to reach `target`: the inverse of `deleverageTargetForRepayUsd`, within 0 … the debt. */
export function deleverageRepayUsdForTarget(position: PositionValues, target: number): number {
  const collateral = position.collateralValueUsd
  const debt = position.debtValueUsd
  const equity = collateral - debt
  if (!(collateral > 0) || !(debt > 0) || !(equity > 0) || !Number.isFinite(target)) return 0
  return Math.min(debt, Math.max(0, collateral - target * equity))
}

/** The repay field's text for an amount in the field's unit: floored so it never states more than is owed. */
export function deleverageRepayInput(amount: number, decimals = 6): string {
  return amount > 0 ? maxFillAmount(amount, decimals) : ""
}
