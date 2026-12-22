import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import type { LoopIntent, LoopMetricsSnapshot, LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { healthFactorOf } from "@/app/lib/loop-system/quote"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

/**
 * The preview of a loop or a deleverage from the figures the page already holds, shown while the chain's own quote is
 * read (two to four seconds): the debt, the health factor and the leverage of the target on screen, before the swaps'
 * costs. The form kept the last quote's health factor until then, 1.83 for a target whose own is 1.63 (S7-27, S7-28).
 * It carries no reviewed call, so nothing can be sent from it.
 */
export function estimateLoopPreview(
  intent: LoopIntent,
  market: LoopMarket,
  position: Pick<LoopPosition, "collateralValueUsd" | "debtValueUsd" | "collateralFactor" | "unpledged">,
): LoopTransactionPreview | null {
  const { actionType, targetLeverage } = intent
  const equity = position.collateralValueUsd - position.debtValueUsd
  if (actionType === "close" || !targetLeverage || targetLeverage < 1 || !(equity > 0)) return null
  const rates = { swapFeeApr: market.swapFeeApr, borrowApr: market.debt.borrowApy }
  const side = (collateralValueUsd: number, debtValueUsd: number): LoopMetricsSnapshot => {
    const leverage = collateralValueUsd / (collateralValueUsd - debtValueUsd)
    return {
      collateralValueUsd,
      debtValueUsd,
      leverage,
      ltv: debtValueUsd / collateralValueUsd,
      healthFactor: healthFactorOf(collateralValueUsd, position.collateralFactor, debtValueUsd) ?? "infinity",
      netApy: loopNetApy(rates.swapFeeApr, rates.borrowApr, leverage),
    }
  }
  const before = side(position.collateralValueUsd, position.debtValueUsd)
  const after = side(equity * targetLeverage, equity * (targetLeverage - 1))
  const debtChange = after.debtValueUsd - before.debtValueUsd
  const healthFactor = after.healthFactor === "infinity" ? null : after.healthFactor
  return {
    intent,
    allowed: true,
    warnings: [],
    validationErrors: [],
    riskLabel:
      healthFactor === null || healthFactor >= 1.5 ? "safe" : healthFactor < market.minHealthFactor ? "danger" : "warning",
    before,
    after,
    stepCount: 1,
    collateralFactor: position.collateralFactor,
    amounts: {
      borrowedUsd: Math.max(0, debtChange),
      repaidUsd: Math.max(0, -debtChange),
      liquidityValueChangeUsd: debtChange,
      returnedUsd: 0,
    },
    rates,
    executionCostUsd: 0,
    otherSymbol: "",
    trade: null,
    platformFee: { action: actionType, usd: frontendFeeUsd(actionType, Math.abs(debtChange)) },
    ...(position.unpledged ? { pledges: true } : {}),
    reviewed: null,
  }
}
