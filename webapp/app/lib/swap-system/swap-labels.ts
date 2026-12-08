import { STATUS_LINES, type StatusLineKey } from "@/app/lib/action-system/status-lines"
import type { SwapRestrictionReason } from "@/app/lib/swap-system/contracts"

/**
 * The swap card's main button, one function for the Swap page and every Swap tab (empty-states spec, Josue
 * 2 Dec 2026): the first state that matches wins. Labels are translation keys; "{symbol}" is the token the swap
 * spends, filled in at render.
 */
export function swapPrimaryLabel(state: {
  swapsAvailable: boolean
  hasInput: boolean
  hasOutput: boolean
  hasBalance: boolean
  amountValid: boolean
  /** The amount is missing or not a positive number (`validation.reason === "invalid_amount"`). */
  amountMissing: boolean
  quoteState: string
}): string {
  if (!state.swapsAvailable) return "Swap unavailable"
  if (!state.hasInput || !state.hasOutput) return "Select token"
  if (!state.hasBalance) return "Insufficient {symbol}"
  if (!state.amountValid) return state.amountMissing ? "Enter an amount" : "Swap unavailable"
  if (state.quoteState === "loading") return "Getting quote…"
  // A pair no venue quotes stays unquotable: a plain, disabled button, never "Try again" (the status line says why).
  if (state.quoteState === "unsupported") return "Swap unavailable"
  if (state.quoteState === "error") return "Try again"
  return "Review"
}

/** The swap form's quote state. "unsupported" is final for the pair; "error" is a transient failure worth retrying. */
export type SwapQuoteState = "idle" | "loading" | "valid" | "unsupported" | "error"

/** The form's quote state from a quote's status: an unsupported pair is told apart from a failure "Try again" can fix. */
export function quoteStateOf(status: string): Exclude<SwapQuoteState, "idle" | "loading"> {
  if (status === "valid") return "valid"
  if (status === "unsupported") return "unsupported"
  return "error"
}

/** An existing key whose form is "Auto" in several locales by design; looked up as is. */
const AUTO_LABEL = "Auto"

/**
 * The review's Max slippage value: the percent the quote's minimum uses, marked Auto while Settings → Max slippage is
 * left on Auto (the gear in the form is gone, so the review is where the user sees which value applies).
 */
export function slippageValueLabel(bps: number, auto: boolean, t: (key: string) => string): string {
  const pct = `${Number((bps / 100).toFixed(2))}%`
  return auto ? `${t(AUTO_LABEL)} · ${pct}` : pct
}

/**
 * The review's Network cost: CoW's network costs, which the order pays from its input (in input-token units), or the
 * Sandbox engine's estimate in USD. "—" when the quote states no cost or its token has no price: the row stays, so
 * nothing below it moves (A12).
 */
export function swapNetworkCostLabel(
  quote: { networkFeeAmount?: number; networkFeeUsd: number },
  inputPriceUsd: number,
  formatUsd: (value: number) => string,
): string {
  const usd = quote.networkFeeAmount !== undefined ? quote.networkFeeAmount * inputPriceUsd : quote.networkFeeUsd
  return Number.isFinite(usd) && usd > 0 ? formatUsd(usd) : "—"
}

/** The status line for a quote that failed, from the quote's status: why it failed, in three words at most. */
export function quoteFailureStatus(status: string | null): StatusLineKey {
  if (status === "unsupported") return STATUS_LINES.pairNotSupported
  if (status === "stale" || status === "expired") return STATUS_LINES.quoteExpired
  return STATUS_LINES.quoteFailed
}

/**
 * The status line for an amount the Swap form can't swap, by the reason the swap rules give. `{amount}` is the
 * limit with its token ("0.001 ETH"); `{symbol}` is the token the swap spends.
 */
export const SWAP_RESTRICTION_STATUS: Record<SwapRestrictionReason, StatusLineKey> = {
  invalid_amount: STATUS_LINES.invalidAmount,
  below_minimum: STATUS_LINES.belowMinimum,
  above_maximum: STATUS_LINES.aboveMaximum,
  insufficient_native_gas: STATUS_LINES.keepGasReserve,
  insufficient_balance: STATUS_LINES.insufficient,
  same_asset: STATUS_LINES.sameToken,
  unsupported_pair: STATUS_LINES.pairNotSupported,
  ineligible_deposited: STATUS_LINES.depositedInLend,
  ineligible_pledged: STATUS_LINES.pledgedAsCollateral,
  ineligible_protocol_locked: STATUS_LINES.lockedByProtocol,
  ineligible_lp_token: STATUS_LINES.notSwappable,
  unsupported_asset: STATUS_LINES.notSwappable,
}
