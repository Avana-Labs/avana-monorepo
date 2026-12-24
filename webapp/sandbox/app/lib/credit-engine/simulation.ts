import { applyBorrowAction } from "./actions"
import {
  calculateBorrowCapacityUsd6,
  calculateCurrentLtvWad,
  calculateHealthFactorWad,
  calculateScopedCreditMetrics,
  type CreditScope,
} from "./metrics"
import type { BorrowAction, BorrowSystemState } from "./types"
import { currentCollateralValueUsd6 } from "./valuation"

export type SimulationRiskLabel = "safe" | "warning" | "danger"

type SimulationMetrics = {
  collateralValueUsd6: bigint
  borrowCapacityUsd6: bigint
  availableBorrowCapacityUsd6: bigint
  totalBorrowedUsd6: bigint
  currentLtvWad: bigint
  healthFactorWad: bigint | null
  /** Collateral × liquidation threshold: what the safe borrowing power is read from, with or without a debt. */
  liquidationValueUsd6: bigint
}

export type SimulationSnapshot = {
  state: BorrowSystemState
  metrics: SimulationMetrics
}

export type BorrowSimulationResult = {
  actionType: BorrowAction["type"]
  allowed: boolean
  warnings: string[]
  validationErrors: string[]
  riskLabel: SimulationRiskLabel
  before: SimulationSnapshot
  after: SimulationSnapshot
}

function scopedCollateralValueUsd6(state: BorrowSystemState, walletId: string, scope?: CreditScope) {
  const account = state.accounts[walletId]
  if (!account) throw new Error(`Unknown wallet ${walletId}`)
  return account.collateralPositions.reduce((sum, position) => {
    const market = state.markets[position.marketId]
    if (!market || !position.collateralEnabled) return sum
    if (typeof scope === "string" && market.spokeId !== scope) return sum
    if (typeof scope === "object" && position.marketId !== scope.marketId) return sum
    return sum + currentCollateralValueUsd6(position, market)
  }, 0n)
}

function snapshot(state: BorrowSystemState, walletId: string, scope?: CreditScope): SimulationSnapshot {
  const metrics = calculateScopedCreditMetrics(state, walletId, scope)
  return {
    state,
    metrics: {
      collateralValueUsd6: scopedCollateralValueUsd6(state, walletId, scope),
      borrowCapacityUsd6: calculateBorrowCapacityUsd6(state, walletId, scope),
      availableBorrowCapacityUsd6: metrics.availableCreditUsd6,
      totalBorrowedUsd6: metrics.totalBorrowedUsd6,
      currentLtvWad: calculateCurrentLtvWad(state, walletId, scope),
      healthFactorWad: calculateHealthFactorWad(state, walletId, scope),
      liquidationValueUsd6: metrics.liquidationValueUsd6,
    },
  }
}

/**
 * The account an action reads: its market's, the same account Portfolio shows (each market is its own account on
 * chain), so a preview's "before" health, collateral and available-to-borrow equal Portfolio's for that market.
 */
function scopeForAction(state: BorrowSystemState, action: BorrowAction): CreditScope | undefined {
  if (action.type === "borrow" || action.type === "supplyCollateral") {
    return { marketId: action.marketId }
  }
  if (action.type === "repay") {
    const debt = state.accounts[action.walletId]?.debtPositions.find(
      (position) => position.id === action.debtPositionId,
    )
    if (!debt) return undefined
    return debt.marketId ? { marketId: debt.marketId } : debt.spokeId
  }
  if (action.type === "removeCollateral" || action.type === "liquidate") {
    const marketId = state.accounts[action.walletId]?.collateralPositions.find(
      (position) => position.id === action.positionId,
    )?.marketId
    return marketId ? { marketId } : undefined
  }
  return undefined
}

function labelRisk(healthFactorWad: bigint | null): SimulationRiskLabel {
  if (healthFactorWad == null) return "safe"
  if (healthFactorWad < 1_000000000000000000n) return "danger"
  if (healthFactorWad < 1_500000000000000000n) return "warning"
  return "safe"
}

function warningsFromSnapshot(actionType: BorrowAction["type"], after: SimulationSnapshot) {
  if (actionType === "claim") {
    return []
  }
  const warnings: string[] = []
  const healthFactor = after.metrics.healthFactorWad
  if (healthFactor != null && healthFactor < 1_500000000000000000n) {
    warnings.push(`${actionType} leaves the position close to liquidation`)
  }
  return warnings
}

function previewAction<TAction extends BorrowAction>(
  state: BorrowSystemState,
  action: TAction,
): BorrowSimulationResult {
  const scope = scopeForAction(state, action)
  const before = snapshot(state, action.walletId, scope)

  try {
    const nextState = applyBorrowAction(state, action)
    const after = snapshot(nextState, action.walletId, scope)
    return {
      actionType: action.type,
      allowed: true,
      warnings: warningsFromSnapshot(action.type, after),
      validationErrors: [],
      riskLabel: labelRisk(after.metrics.healthFactorWad),
      before,
      after,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      actionType: action.type,
      allowed: false,
      warnings: [],
      validationErrors: [message],
      riskLabel: labelRisk(before.metrics.healthFactorWad),
      before,
      after: before,
    }
  }
}

export function simulateDeposit(state: BorrowSystemState, action: Extract<BorrowAction, { type: "supplyCollateral" }>) {
  return previewAction(state, action)
}

export function simulateBorrow(state: BorrowSystemState, action: Extract<BorrowAction, { type: "borrow" }>) {
  return previewAction(state, action)
}

export function simulateRepay(state: BorrowSystemState, action: Extract<BorrowAction, { type: "repay" }>) {
  return previewAction(state, action)
}

export function simulateWithdraw(
  state: BorrowSystemState,
  action: Extract<BorrowAction, { type: "removeCollateral" }>,
) {
  return previewAction(state, action)
}

export function simulateLiquidation(state: BorrowSystemState, action: Extract<BorrowAction, { type: "liquidate" }>) {
  return previewAction(state, action)
}

export function simulateClaim(state: BorrowSystemState, action: Extract<BorrowAction, { type: "claim" }>) {
  return previewAction(state, action)
}
