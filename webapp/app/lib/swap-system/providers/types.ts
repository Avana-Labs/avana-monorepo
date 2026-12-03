import type { SwapQuote, SwapQuoteRequest } from "../quote-types"

/**
 * Where swap quotes come from: CoW Protocol, on the chains it serves (`cow-swap.ts`). A chain CoW does not serve has
 * no swap. The Swap UI reads quotes through this one interface.
 */
export type SwapProviderId = "cow-swap"

export type SwapQuoteProvider = {
  readonly id: SwapProviderId
  /** Shown as the quote's provider. */
  readonly name: string
  quote(request: SwapQuoteRequest): Promise<SwapQuote>
}
