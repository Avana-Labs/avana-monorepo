import { formatUnits, parseUnits } from "@/app/lib/web3/units"
import { maxFillAmount } from "@/app/lib/action-system/amount-input"
import { NATIVE_GAS_RESERVE_ETH, getSwapAsset, getSwapPair } from "./catalog"
import type { SwapAmountValidationResult, SwapContext, SwapEligibilityResult, UserAssetBalance } from "./contracts"

function sourceRestriction(balance: UserAssetBalance): SwapEligibilityResult | null {
  if (balance.sourceType === "wallet") return null
  if (balance.sourceType === "lend_deposited") {
    return { eligible: false, availableAmount: 0, reason: "ineligible_deposited" }
  }
  if (balance.sourceType === "borrow_collateral_pledged" || balance.sourceType === "borrow_collateral_unpledged") {
    return { eligible: false, availableAmount: 0, reason: "ineligible_pledged" }
  }
  return { eligible: false, availableAmount: 0, reason: "ineligible_protocol_locked" }
}

export function getSwapEligibility(balance: UserAssetBalance, context: SwapContext): SwapEligibilityResult {
  const asset = getSwapAsset(balance.assetId)
  if (!asset || asset.chainId !== context.chainId) {
    return { eligible: false, availableAmount: 0, reason: "unsupported_asset" }
  }
  if (asset.isLpToken) {
    return { eligible: false, availableAmount: 0, reason: "ineligible_lp_token" }
  }
  if (!asset.isSwapEnabled) {
    return { eligible: false, availableAmount: 0, reason: "unsupported_asset" }
  }

  const restricted = sourceRestriction(balance)
  if (restricted) return restricted

  if (context.outputAssetId) {
    if (balance.assetId === context.outputAssetId) {
      return { eligible: false, availableAmount: balance.amount, reason: "same_asset" }
    }
    const pair = getSwapPair(balance.assetId, context.outputAssetId, context.chainId)
    if (!pair?.isEnabled) {
      return { eligible: false, availableAmount: balance.amount, reason: "unsupported_pair" }
    }
  }

  if (balance.amount <= 0) {
    return { eligible: false, availableAmount: 0, reason: "insufficient_balance" }
  }

  return { eligible: true, availableAmount: balance.amount }
}

/**
 * The most a swap can sell, as exact decimal text: the balance, less the gas reserve on the native token (subtracted
 * in base units). A row read from the chain gives its exact text, so an 18-decimal balance never reads above what the
 * wallet holds. "0" when the balance cannot be sold. Max fills from this text.
 */
export function getMaxSwapInputText(balance: UserAssetBalance, context: SwapContext): string {
  const eligibility = getSwapEligibility(balance, context)
  const asset = getSwapAsset(balance.assetId)
  if (!eligibility.eligible || !asset) return "0"
  const held = maxFillAmount(balance.exactAmount ?? eligibility.availableAmount, asset.decimals)
  if (!asset.isNative) return held
  const units = (value: number | string) => parseUnits(maxFillAmount(value, asset.decimals), asset.decimals)
  const left = units(held) - units(NATIVE_GAS_RESERVE_ETH)
  return left > 0n ? formatUnits(left, asset.decimals) : "0"
}

/**
 * The amount a Sandbox swap sells for the Sell field's text. Max fills the field at the token's shown decimals, cut
 * down, so 23,543.4999 GHO sold 23,543.49 and left a dust balance of 0.01: a field that holds Max sells the whole of it.
 */
export function sandboxSoldText(amountText: string, balance: UserAssetBalance, context: SwapContext, decimals: number): string {
  const maxText = getMaxSwapInputText(balance, context)
  return Number(maxText) > 0 && amountText.trim() === maxFillAmount(maxText, decimals) ? maxText : amountText
}

export function getMaxSwapInputAmount(balance: UserAssetBalance, context: SwapContext) {
  const eligibility = getSwapEligibility(balance, context)
  if (!eligibility.eligible) return 0
  const asset = getSwapAsset(balance.assetId)
  if (!asset?.isNative) return eligibility.availableAmount
  // The reserve comes off in base units: in floats 0.009 − 0.002 is 0.006999999999999999 (Max filled 0.006999).
  return Number(getMaxSwapInputText(balance, context))
}

/**
 * The amount to quote: the typed Sell amount as soon as it is a positive number, whatever the wallet holds, so Buy
 * shows the swap's output while the user types; null otherwise. The swap itself still waits for a valid amount.
 */
export function swapQuoteAmount(amountText: string): number | null {
  const trimmed = amountText.trim()
  if (!/^(?:\d+|\d*\.\d+)$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

export function validateSwapInputAmount({
  amountText,
  balance,
  context,
}: {
  amountText: string
  balance: UserAssetBalance
  context: SwapContext
}): SwapAmountValidationResult {
  const parsed = Number(amountText)
  const maxAmount = getMaxSwapInputAmount(balance, context)
  const asset = getSwapAsset(balance.assetId)

  if (!Number.isFinite(parsed) || parsed <= 0 || !/^(?:\d+|\d*\.\d+)$/.test(amountText.trim())) {
    return { valid: false, amount: null, maxAmount, reason: "invalid_amount" }
  }

  const eligibility = getSwapEligibility(balance, context)
  if (!eligibility.eligible) {
    return { valid: false, amount: parsed, maxAmount, reason: eligibility.reason }
  }

  if (asset && parsed < asset.minimumSwapAmount) {
    return { valid: false, amount: parsed, maxAmount, reason: "below_minimum" }
  }
  if (asset && parsed > asset.maximumSwapAmount) {
    return { valid: false, amount: parsed, maxAmount, reason: "above_maximum" }
  }
  // More than the wallet holds is a balance problem; only an amount inside the balance that eats the gas reserve asks
  // to keep ETH for network fees.
  if (parsed > eligibility.availableAmount) {
    return { valid: false, amount: parsed, maxAmount, reason: "insufficient_balance" }
  }
  if (asset?.isNative && parsed > maxAmount) {
    return { valid: false, amount: parsed, maxAmount, reason: "insufficient_native_gas" }
  }
  if (parsed > maxAmount) {
    return { valid: false, amount: parsed, maxAmount, reason: "insufficient_balance" }
  }

  return { valid: true, amount: parsed, maxAmount }
}
