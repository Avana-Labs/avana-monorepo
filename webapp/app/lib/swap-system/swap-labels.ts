import { STATUS_LINES, type StatusLineKey } from "@/app/lib/action-system/status-lines"
import { mainButtonState, MAIN_BUTTON_LABELS, type MainButtonState, type MainButtonStep } from "@/app/lib/action-system/main-button"
import type { SwapRestrictionReason } from "@/app/lib/swap-system/contracts"
import { formatNumber } from "@/app/lib/currency/format"
import { formatPercent } from "@/app/lib/format"
import { walletFlowUi } from "@/app/lib/action-system/wallet-flow"

/** The first match wins: no swap on this chain, a token to pick, an empty wallet, no amount, an amount the swap rules refuse, a pair no venue quotes, a quote that failed for now ("Try again"), a quote loading, then the swap itself, amber past 3 % impact. */
export function swapButtonState(o: {
  access?: MainButtonStep | null
  wrongNetwork?: MainButtonStep | null
  working?: boolean
  swapsAvailable: boolean
  hasInput: boolean
  hasOutput: boolean
  onSelectToken: () => void
  hasBalance: boolean
  amountMissing: boolean
  /** Why the swap rules refuse the amount, already filled in (`swapRestrictionLabel`); null when they accept it. */
  restriction: string | null
  quoteState: SwapQuoteState
  quoteReady: boolean
  priceImpactPct: number
  actionLabel: string
  onReview: () => void
  onRetry: () => void
}): MainButtonState {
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

export const HIGH_PRICE_IMPACT_PCT = 3

/** Whether a swap asks to accept its price impact before it is sent: past 3 %, or unknown (a token with no price), which may be any size. */
export function needsImpactConsent(pct: number | null): boolean {
  return pct === null || pct >= HIGH_PRICE_IMPACT_PCT
}

/** The impact the amber button names, rounded for a 2–3 word label ("6% impact", "3.4% impact"). */
export function impactPctLabel(pct: number): string {
  return formatNumber(pct, { maximumFractionDigits: pct >= 10 ? 0 : 1 })
}

/** Why the swap rules refuse an amount, filled in for the button: `{amount}` is the limit with its token ("0.001 ETH"), `{symbol}` the token the swap spends. */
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

export function quoteStateOf(status: string): Exclude<SwapQuoteState, "idle" | "loading"> {
  if (status === "valid") return "valid"
  if (status === "unsupported") return "unsupported"
  return "error"
}

const AUTO_LABEL = "Auto"

/** The review's Max slippage value: the percent the quote's minimum uses, marked Auto while Settings → Max slippage is left on Auto (the gear in the form is gone, so the review is where the user sees which value applies). */
export function slippageValueLabel(bps: number, auto: boolean, t: (key: string) => string): string {
  // Two decimals in the viewer's digits, as every percentage ("Auto · 0.50%", "0,50 %" never beside "0.5%").
  const pct = formatPercent(bps / 100)
  return auto ? `${t(AUTO_LABEL)} · ${pct}` : pct
}

/** Avana's fee in dollars, valued in the token it is taken in: the output for a router that takes a portion of the tokens bought. */
export function swapFeeUsd(
  quote: { feeAmount: number; feeInOutput?: boolean },
  inputPriceUsd: number,
  outputPriceUsd: number,
): number {
  return quote.feeAmount * (quote.feeInOutput ? outputPriceUsd : inputPriceUsd)
}

/** Avana's fee in the token it is taken in, as every action's fee reads ("0.10 USDC", "0.00006 WETH ($0.09)"), and its tokens for the receipt. */
export function swapFeeFigures(
  quote: { feeAmount: number; feeInOutput?: boolean },
  input: { symbol: string; priceUsd: number },
  output: { symbol: string; priceUsd: number },
): { platformFeeLabel: string; platformFeeTokens?: string } {
  const token = quote.feeInOutput ? output : input
  const usd = swapFeeUsd(quote, input.priceUsd, output.priceUsd)
  const { platformFeeLabel, platformFeeTokens } = walletFlowUi({ fees: [{ symbol: token.symbol, amount: quote.feeAmount, usd }] })
  return { platformFeeLabel, ...(platformFeeTokens ? { platformFeeTokens } : {}) }
}

export function swapFeeLabel(
  quote: { feeAmount: number; feeInOutput?: boolean },
  input: { symbol: string; priceUsd: number },
  output: { symbol: string; priceUsd: number },
): string {
  return swapFeeFigures(quote, input, output).platformFeeLabel
}

/**
 * The fee rate a quote charges a pair: none on a wrap or unwrap (ETH and WETH), the front-end rate on any other swap,
 * in whole bps as the swap routers take it (a member's 9.8 is 9), so an estimate before the quote matches the quote.
 */
export function pairSwapFeeBps(inputSymbol: string | undefined, outputSymbol: string | undefined, feeBps: number): number {
  const pair = [inputSymbol?.toUpperCase(), outputSymbol?.toUpperCase()].sort().join("/")
  if (pair === "ETH/WETH" || !Number.isFinite(feeBps)) return 0
  return Math.max(0, Math.floor(feeBps))
}

/**
 * The dollar value of the tokens a swap buys. The oracle price of the token bought can sit above the pool the quote
 * trades in, which would show more bought than sold: the value is then capped at what the quote pays for them, the
 * amount sold less Avana's fee. A worse quote (price impact) still shows its loss at the oracle price.
 */
export function swapBuyValueUsd(
  outputAmount: number,
  outputPriceUsd: number,
  inputAmount: number | null,
  inputPriceUsd: number,
  feeBps: number,
): number {
  const atOracle = outputAmount * outputPriceUsd
  if (inputAmount === null || !(inputAmount > 0) || !Number.isFinite(inputPriceUsd) || !(inputPriceUsd > 0)) return atOracle
  const atQuote = inputAmount * inputPriceUsd * (1 - Math.max(0, feeBps) / 10_000)
  return Number.isFinite(atOracle) ? Math.min(atOracle, atQuote) : atOracle
}

/** A fee estimated before any quote: the front-end rate on the tokens bought, at their price, as a live quote takes it. */
export function estimatedSwapFeeUsd(outputAmount: number, outputPriceUsd: number, feeBps: number): number {
  return outputAmount > 0 && outputPriceUsd > 0 ? (outputAmount * outputPriceUsd * feeBps) / 10_000 : 0
}

/** The review's Network cost: CoW's network costs, which the order pays from its input (in input-token units), or the Sandbox engine's estimate in USD. */
export function swapNetworkCostLabel(
  quote: { networkFeeAmount?: number; networkFeeUsd: number },
  inputPriceUsd: number,
  formatUsd: (value: number) => string,
): string {
  const usd =
    quote.networkFeeUsd > 0
      ? quote.networkFeeUsd
      : quote.networkFeeAmount !== undefined
        ? quote.networkFeeAmount * inputPriceUsd
        : quote.networkFeeUsd
  // An estimate, as every action's network cost reads it ("~ $0.24").
  return Number.isFinite(usd) && usd > 0 ? `~ ${formatUsd(usd)}` : "—"
}

/** The status line for an amount the Swap form can't swap, by the reason the swap rules give. `{amount}` is the limit with its token ("0.001 ETH"); `{symbol}` is the token the swap spends. */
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
