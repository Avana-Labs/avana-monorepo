import {
  calculateMarketCreditMetrics,
  calculateSpokeCreditMetrics,
  currentCollateralValueUsd6,
  currentDebtValueUsd6,
  formatFixed,
  type BorrowSystemState,
} from "@/app/lib/borrow-system/model"
import { TRANSACTIONS_UNAVAILABLE } from "@/app/lib/borrow-system/production-transaction-adapter"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { debtBorrowAprPct } from "@/app/lib/borrow-system/selectors"

// Local models of the Borrow flows, for the figures a page shows beside its preview (a repay's
// remaining debt, a withdrawal's safe share). The action previews themselves, with the after-action
// health factor, come from the chain (`previewBorrowOnChain`: the Spoke's account data and the LP
// vault); the borrow model here never confirms an action.

function fixedToNumber(value: bigint, decimals: number) {
  return Number.parseFloat(formatFixed(value, decimals))
}

export function buildBorrowPreviewModel(
  _state: BorrowSystemState,
  _walletId: string,
  _marketId: string,
  assetId: string | null,
  amountUsd: number,
) {
  return {
    isEmpty: amountUsd <= 0,
    isValid: false,
    exceedsBorrowPower: false,
    healthFactor: null as number | null,
    remainingBorrowPowerUsd: 0,
    progressPercent: 0,
    warningMessage: amountUsd > 0 && assetId ? TRANSACTIONS_UNAVAILABLE : (null as string | null),
  }
}

/**
 * A repay over the debt by more than rounding. The debt read here is not accrued to now and Max fills a rounded
 * token amount, so repaying exactly the 20 USDC borrowed read "Reduce amount" (#54); a cent or 0.01% over is a full
 * repay, which the engine caps at the debt.
 */
export function repayExceedsDebt(amountUsd: number, debtUsd: number) {
  return amountUsd - debtUsd > Math.max(0.01, debtUsd * 1e-4)
}

export function buildRepayPreviewModel(
  state: BorrowSystemState,
  walletId: string,
  debtPositionId: string | null,
  amountUsd: number,
) {
  const debtPosition = debtPositionId
    ? (state.accounts[walletId]?.debtPositions.find((position) => position.id === debtPositionId) ?? null)
    : null
  const currentDebtUsd = debtPosition ? fixedToNumber(currentDebtValueUsd6(debtPosition), 6) : 0
  // The debt's APR from the one source the debt row and the Borrow list use (debtBorrowAprPct); it read $0.00 for a
  // 500 GHO repay at 5.31% on anvil (AN-6).
  const asset = debtPosition ? state.assets[debtPosition.assetId] : undefined
  const marketId = debtPosition?.marketId
  const aprPct =
    debtPosition && asset
      ? debtBorrowAprPct(asset.borrowConfig.baseBorrowAprWad, marketId ? state.markets[marketId] : undefined, () =>
          (marketId && state.markets[marketId]
            ? calculateMarketCreditMetrics(state, walletId, marketId)
            : calculateSpokeCreditMetrics(state, walletId, debtPosition.spokeId)
          ).riskPremiumWad,
        )
      : 0
  const repaidUsd = Math.min(Math.max(0, amountUsd), currentDebtUsd)
  // At the APY the row quotes, as Portfolio's yearly interest reads.
  const yearlyInterestSavedUsd = Number.isFinite(aprPct) && aprPct > 0 ? (repaidUsd * aprToApyPct(aprPct)) / 100 : 0
  return {
    isEmpty: amountUsd <= 0,
    isValid: false,
    exceedsDebt: repayExceedsDebt(amountUsd, currentDebtUsd),
    remainingDebtUsd: currentDebtUsd,
    healthFactorAfter: null as number | null,
    yearlyInterestSavedUsd,
    warningMessage: debtPosition ? (amountUsd > 0 ? TRANSACTIONS_UNAVAILABLE : null) : "No debt selected",
  }
}

export function buildWithdrawPreviewModel(
  state: BorrowSystemState,
  walletId: string,
  marketId: string,
  percent: number,
) {
  const position = state.accounts[walletId]?.collateralPositions.find((entry) => entry.marketId === marketId) ?? null
  const market = state.markets[marketId]
  const currentCollateralUsd = position && market ? fixedToNumber(currentCollateralValueUsd6(position, market), 6) : 0
  return {
    isUnsafe: false,
    healthFactorAfter: null as number | null,
    removeUsd: Math.round((currentCollateralUsd * Math.max(0, percent)) / 100),
    afterCollateralUsd: currentCollateralUsd,
    safePercent: 0,
    warningMessage: position && percent > 0 ? TRANSACTIONS_UNAVAILABLE : (null as string | null),
  }
}

export function buildDepositPreviewModel(
  _state: BorrowSystemState,
  _walletId: string,
  _marketId: string,
  amountUsd: number,
) {
  return {
    isEmpty: amountUsd <= 0,
    isValid: false,
    borrowCapacityUsd: 0,
    borrowPowerDeltaUsd: 0,
    collateralValueUsd: 0,
    healthFactor: null as number | null,
    warningMessage: amountUsd > 0 ? TRANSACTIONS_UNAVAILABLE : (null as string | null),
  }
}
