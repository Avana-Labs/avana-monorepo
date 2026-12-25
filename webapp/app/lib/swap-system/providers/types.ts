import type { SwapQuote, SwapQuoteRequest } from "../quote-types"

export type SwapProviderId = "cow-swap" | "uniswap"

export type SwapQuoteProvider = {
  readonly id: SwapProviderId
  readonly name: string
  quote(request: SwapQuoteRequest): Promise<SwapQuote>
}
