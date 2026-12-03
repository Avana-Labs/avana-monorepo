import type { SwapQuote, SwapQuoteRequest } from "../quote-types"

/**
 * Where swap quotes come from: Uniswap's Universal Router on Ethereum Sepolia (`uniswap.ts`), CoW Protocol on the
 * other chains it serves (`cow-swap.ts`). A chain neither serves has no swap. The Swap UI reads quotes through this
 * one interface.
 */
export type SwapProviderId = "cow-swap" | "uniswap"

export type SwapQuoteProvider = {
  readonly id: SwapProviderId
  /** Shown as the quote's provider. */
  readonly name: string
  quote(request: SwapQuoteRequest): Promise<SwapQuote>
}
