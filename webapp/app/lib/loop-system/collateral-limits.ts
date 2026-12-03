// A loop is capped by two things: what the position can carry (its health factor, enforced by the quote) and what
// the market can lend (the debt reserve's available liquidity). These helpers hold the second cap and the price
// guard every USD figure of the action shares.

import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionAmount, formatActionApproxUsd, formatActionFeeSummary } from "@/app/lib/action-system/formatters"

/**
 * Maximum amount (in token units) the market can absorb, capped by the smaller of the market's available liquidity
 * and an optional wallet-side budget. Returns null if the inputs can't yield a meaningful cap.
 */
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

/**
 * The price a USD figure of the action is valued at: the live Convex price when it is a usable positive number,
 * otherwise the fallback (the market row's price). A plain `live ?? fallback` let a 0/NaN reading through and
 * zeroed every client-side USD figure.
 */
export function resolveLoopCollateralPriceUsd(
  livePriceUsd: number | undefined | null,
  fallbackPriceUsd: number,
): number {
  if (livePriceUsd != null && Number.isFinite(livePriceUsd) && livePriceUsd > 0) return livePriceUsd
  return fallbackPriceUsd
}

/** True when the amount exceeds the cap. */
export function exceedsLoopCollateralCap(amount: number, maxAmount: number | null): boolean {
  if (maxAmount == null) return false
  if (!Number.isFinite(amount)) return true
  return amount > maxAmount
}

/** Untranslated reason for a loop whose borrow exceeds the market's liquidity; the UI passes it through `t()`. */
export const LOOP_OVER_CAP_REASON = "The loop borrows more than the market can lend. Max {amount}."

export function loopOverCapReason(
  symbol: string,
  maxAmount: number,
  t: (key: string) => string = (key) => key,
): string {
  return t(LOOP_OVER_CAP_REASON).replace("{amount}", formatActionAmount(maxAmount, symbol, 6))
}

/** A blocked preview shown when the loop would borrow more than the market can lend. */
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
    // The front-end fee (Q-409) of a loop is on the total borrowed.
    platformFeeLabel: formatActionFeeSummary("loop", options.borrowAmount * options.borrowPriceUsd),
    risk: null,
    blockedReason: reason,
    validationErrors: [reason],
    warnings: [],
  }
}
