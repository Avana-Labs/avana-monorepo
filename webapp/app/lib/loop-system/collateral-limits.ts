// A loop is capped by two things: what the position can carry (its health factor, enforced by the quote) and what the market can lend (the debt reserve's available liquidity).

import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionAmount, formatActionApproxUsd } from "@/app/lib/action-system/formatters"
import { walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"

/** Maximum amount (in token units) the market can absorb, capped by the smaller of the market's available liquidity and an optional wallet-side budget. */
export function maxLoopCollateralAmount(
  availableLiquidityUsd: number,
  priceUsd: number,
  walletBalanceUsd: number = Number.POSITIVE_INFINITY,
): number | null {
  if (!Number.isFinite(availableLiquidityUsd) || availableLiquidityUsd <= 0) return null
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return null
  if (Number.isFinite(walletBalanceUsd) && walletBalanceUsd <= 0) return 0
  const capUsd = Math.min(availableLiquidityUsd, Math.max(0, walletBalanceUsd))
  if (capUsd <= 0) return Number.isFinite(walletBalanceUsd) ? 0 : null
  return capUsd / priceUsd
}

/** The price a USD figure of the action is valued at: the live Convex price when it is a usable positive number, otherwise the fallback (the market row's price). */
export function resolveLoopCollateralPriceUsd(
  livePriceUsd: number | undefined | null,
  fallbackPriceUsd: number,
): number {
  if (livePriceUsd != null && Number.isFinite(livePriceUsd) && livePriceUsd > 0) return livePriceUsd
  return fallbackPriceUsd
}

export function exceedsLoopCollateralCap(amount: number, maxAmount: number | null): boolean {
  if (maxAmount == null) return false
  if (!Number.isFinite(amount)) return true
  return amount > maxAmount
}

export const LOOP_OVER_CAP_REASON = "This position borrows more than the market can lend. Max {amount}."

export function loopOverCapReason(
  symbol: string,
  maxAmount: number,
  t: (key: string) => string = (key) => key,
): string {
  return t(LOOP_OVER_CAP_REASON).replace("{amount}", formatActionAmount(maxAmount, symbol, 6))
}

export function buildLoopOverCapPreviewUi(options: {
  collateralSymbol: string
  borrowSymbol: string
  borrowAmount: number
  borrowPriceUsd: number
  marketLabel: string
  leverage: number
  maxBorrowAmount: number
  t?: (key: string) => string
}): ActionPreviewUi {
  const reason = loopOverCapReason(options.borrowSymbol, options.maxBorrowAmount, options.t)
  const feeUsd = frontendFeeUsd("loop", options.borrowAmount * options.borrowPriceUsd)
  return {
    allowed: false,
    amountTitle: "Collateral",
    amountLabel: formatActionAmount(options.borrowAmount, options.borrowSymbol, 6),
    amountValue: String(options.borrowAmount),
    assetLabel: options.collateralSymbol,
    assetSymbol: options.collateralSymbol,
    amountUsdLabel: formatActionApproxUsd(options.borrowAmount * options.borrowPriceUsd),
    rateLabel: "",
    rateValue: "",
    marketLabel: "Market",
    marketValue: "",
    balanceLabel: "Available",
    balanceValue: formatActionAmount(options.maxBorrowAmount, options.borrowSymbol, 6),
    maxAmount: options.maxBorrowAmount,
    metrics: [],
    // In the borrowed token it is taken in, as the loop review reads it.
    platformFeeLabel: walletFlowUi({
      fees: [{ symbol: options.borrowSymbol, amount: options.borrowPriceUsd > 0 ? feeUsd / options.borrowPriceUsd : 0, usd: feeUsd }],
    }).platformFeeLabel,
    risk: null,
    blockedReason: reason,
    validationErrors: [reason],
    warnings: [],
  }
}
