import { maxFillAmount } from "@/app/lib/action-system/amount-input"

/**
 * The Sell amount after the switch between Sell and Buy (QA #12): what Buy showed becomes what is sold, cut to the new
 * Sell token's input decimals, so the two fields trade places. With no quoted Buy amount yet, the typed amount stays.
 */
export function flippedSwapAmount(buyAmount: number | null, typed: string, sellDecimals: number): string {
  if (buyAmount === null || !Number.isFinite(buyAmount) || buyAmount <= 0) return typed
  const next = maxFillAmount(buyAmount, sellDecimals)
  return next === "0" ? typed : next
}
