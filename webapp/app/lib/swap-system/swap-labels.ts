import { STATUS_LINES, type StatusLineKey } from "@/app/lib/action-system/status-lines"
import { mainButtonState, MAIN_BUTTON_LABELS, type MainButtonState, type MainButtonStep } from "@/app/lib/action-system/main-button"
import type { SwapRestrictionReason } from "@/app/lib/swap-system/contracts"
import { formatNumber } from "@/app/lib/currency/format"
import { formatPercent } from "@/app/lib/format"

/**
 * The main button of every swap form (the home Swap card, /swap and every Swap tab), as one state for
 * `ActionMainButton` (owner's button design, 8 Dec 2026): the button is the form's only text. The first match wins:
 * no swap on this chain, a token to pick, an empty wallet, no amount, an amount the swap rules refuse, a pair no venue
 * quotes, a quote that failed for now ("Try again"), a quote loading, then the swap itself, amber past 3 % impact.
 * The access and network steps and a swap being sent come first (`mainButtonState`).
 */
export function swapButtonState(o: {
  access?: MainButtonStep | null
  wrongNetwork?: MainButtonStep | null
  working?: boolean
  swapsAvailable: boolean
  hasInput: boolean
  hasOutput: boolean
  /** Opens the picker of the side still empty. */
  onSelectToken: () => void
  hasBalance: boolean
  /** No amount typed (or not a number yet). */
  amountMissing: boolean
  /** Why the swap rules refuse the amount, already filled in (`swapRestrictionLabel`); null when they accept it. */
  restriction: string | null
  quoteState: SwapQuoteState
  /** The quote for the amount on screen is in and can be reviewed. */
  quoteReady: boolean
  priceImpactPct: number
  /** The ready label, already translated: "Swap 50 USDC". */
  actionLabel: string
  onReview: () => void
  onRetry: () => void
}): MainButtonState {
  // Uniswap's empty card: the token pill is the brand button, the main button is a grey "Select token".
  const step = null
  const reason = !o.swapsAvailable
    ? STATUS_LINES.noSwaps
    : !o.hasInput || !o.hasOutput
      ? SELECT_A_TOKEN
      : !o.hasBalance
      ? STATUS_LINES.insufficient
      : !o.amountMissing && o.restriction
        ? o.restriction
        : !o.amountMissing && o.quoteState === "unsupported"
          ? STATUS_LINES.pairUnavailable
          : null
  return mainButtonState({
    access: o.access,
    wrongNetwork: o.wrongNetwork,
    working: o.working,
    step,
    // Only a failure retrying can fix: a quote that timed out or expired, never an amount or pair the swap refuses.
    retry: !reason && !o.amountMissing && o.quoteState === "error" ? o.onRetry : null,
    reason,
    needsAmount: o.amountMissing,
    quoting: o.quoteState === "loading" || (o.quoteState === "valid" && !o.quoteReady),
    risk: o.priceImpactPct >= HIGH_PRICE_IMPACT_PCT ? MAIN_BUTTON_LABELS.impact : null,
    action: { label: o.actionLabel, onClick: o.onReview },
  })
}

export const SELECT_A_TOKEN = "Select token"

/** Price impact from which the swap button turns amber and Review asks the user to accept it. */
export const HIGH_PRICE_IMPACT_PCT = 3

/** The impact the amber button names, rounded for a 2–3 word label ("6% impact", "3.4% impact"). */
export function impactPctLabel(pct: number): string {
  // The viewer's digits ("3,4" in German), as every figure beside it.
  return formatNumber(pct, { maximumFractionDigits: pct >= 10 ? 0 : 1 })
}

/**
 * Why the swap rules refuse an amount, filled in for the button: `{amount}` is the limit with its token ("0.001 ETH"),
 * `{symbol}` the token the swap spends.
 */
export function swapRestrictionLabel(
  reason: SwapRestrictionReason,
  asset: { symbol: string; minimumSwapAmount: number; maximumSwapAmount: number },
  t: (key: string) => string,
  formatAmount: (value: number) => string,
  gasReserve: number,
): string {
  const limit =
    reason === "below_minimum"
      ? `${formatNumber(asset.minimumSwapAmount, { maximumFractionDigits: 8 })} ${asset.symbol}`
      : reason === "above_maximum"
        ? `${formatAmount(asset.maximumSwapAmount)} ${asset.symbol}`
        : reason === "insufficient_native_gas"
          ? formatAmount(gasReserve)
          : ""
  return t(SWAP_RESTRICTION_STATUS[reason]).replace("{amount}", limit).replace("{symbol}", asset.symbol)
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
  // Two decimals in the viewer's digits, as every percentage ("Auto · 0.50%", "0,50 %" never beside "0.5%").
  const pct = formatPercent(bps / 100)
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
  // A stated USD fee wins (Sandbox): the receipt stores that number, so the review and the receipt agree.
  const usd =
    quote.networkFeeUsd > 0
      ? quote.networkFeeUsd
      : quote.networkFeeAmount !== undefined
        ? quote.networkFeeAmount * inputPriceUsd
        : quote.networkFeeUsd
  return Number.isFinite(usd) && usd > 0 ? formatUsd(usd) : "—"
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
  unsupported_pair: STATUS_LINES.pairUnavailable,
  ineligible_deposited: STATUS_LINES.depositedInLend,
  ineligible_pledged: STATUS_LINES.pledgedAsCollateral,
  ineligible_protocol_locked: STATUS_LINES.lockedByProtocol,
  ineligible_lp_token: STATUS_LINES.notSwappable,
  unsupported_asset: STATUS_LINES.notSwappable,
}
