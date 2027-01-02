import type { SwapRestrictionReason, UserAssetBalance } from "./contracts"

export type SwapQuoteStatus = "idle" | "loading" | "valid" | "stale" | "expired" | "unsupported" | "error"

export type SwapQuoteRequest = {
  walletId: string
  chainId: number
  inputAssetId: string
  outputAssetId: string
  inputAmount: number
  /** Settings → Max slippage, in bps: the value set there, or the Auto default when none is set. */
  slippageBps: number
  /** False when the user set Max slippage in Settings: the order then uses exactly `slippageBps`. */
  autoSlippage?: boolean
  requestedAt?: number
}

/** The key a quote is kept under: its chain, pair, input amount and max slippage (with whether it is Auto). */
export function swapQuoteKey(
  request: Pick<
    SwapQuoteRequest,
    "chainId" | "inputAssetId" | "outputAssetId" | "inputAmount" | "slippageBps" | "autoSlippage"
  >,
): string {
  return [
    request.chainId,
    request.inputAssetId,
    request.outputAssetId,
    request.inputAmount,
    request.slippageBps,
    request.autoSlippage === false ? "set" : "auto",
  ].join("|")
}

export type SwapQuote = {
  id: string
  status: SwapQuoteStatus
  provider: string
  chainId: number
  inputAssetId: string
  outputAssetId: string
  inputAmount: number
  estimatedOutputAmount: number
  minimumOutputAmount: number
  exchangeRate: number
  /** Avana's fee, in the input token or, with `feeInOutput`, in the output token the router takes it from. */
  feeAmount: number
  feeInOutput?: boolean
  feeBps: number
  /** The provider's own figure; 0 when it states none (`shownPriceImpactPct` then measures it against USD prices). */
  priceImpactPct: number
  slippageBps: number
  networkFeeUsd: number
  /** The network costs the order pays from its input, in input-token units (CoW quotes). */
  networkFeeAmount?: number
  expiresAt: number
  createdAt: number
  route: string[]
  rejectionReason?: SwapRestrictionReason
}

export function getQuoteStatus(quote: SwapQuote, now = Date.now()) {
  if (quote.status !== "valid" && quote.status !== "stale") return quote.status
  return now >= quote.expiresAt ? "expired" : quote.status
}

export function isQuoteUsable(quote: SwapQuote, now = Date.now()) {
  return getQuoteStatus(quote, now) === "valid"
}

export function unsupportedSwapQuote(request: SwapQuoteRequest, now = Date.now()): SwapQuote {
  return {
    id: `quote-${request.inputAssetId}-${request.outputAssetId}-${now}`,
    status: "unsupported",
    provider: "CoW Protocol",
    chainId: request.chainId,
    inputAssetId: request.inputAssetId,
    outputAssetId: request.outputAssetId,
    inputAmount: request.inputAmount,
    estimatedOutputAmount: 0,
    minimumOutputAmount: 0,
    exchangeRate: 0,
    feeAmount: 0,
    feeBps: 0,
    priceImpactPct: 0,
    slippageBps: request.slippageBps,
    networkFeeUsd: 0,
    expiresAt: now,
    createdAt: now,
    route: [],
    rejectionReason: "unsupported_pair",
  }
}

export type SwapTransactionStatus =
  "approval_pending" | "approval_confirmed" | "swap_pending" | "confirmed" | "failed" | "rejected" | "expired"

export type SwapTransactionRecord = {
  id: string
  walletId: string
  inputAssetId: string
  outputAssetId: string
  inputAmount: number
  outputAmount: number
  minimumOutputAmount: number
  quoteId: string
  provider: string
  exchangeRate: number
  priceImpactPct: number
  slippageBps: number
  networkFeeUsd: number
  route: string[]
  approvalTransactionHash?: string
  swapTransactionHash?: string
  orderId?: string
  orderUrl?: string
  /** The transaction that placed the order on chain: EthFlow's `createOrder` (native input) or `setPreSignature`. */
  orderTransactionHash?: string
  status: SwapTransactionStatus
  failureReason?: string
  createdAt: number
  confirmedAt?: number
}

export type SwapSystemState = {
  balances: UserAssetBalance[]
  allowances: Record<string, number>
  transactions: SwapTransactionRecord[]
}

export type SwapExecutionOptions = {
  rejectApproval?: boolean
  failApproval?: boolean
  rejectSwap?: boolean
  revertSwap?: boolean
  now?: number
}
