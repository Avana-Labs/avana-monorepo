import { cowSupportsChain } from "./cow-swap"
import type { SwapProviderId } from "./types"
import { uniswapSwapsOn } from "./uniswap"

export type { SwapProviderId, SwapQuoteProvider } from "./types"
export {
  COW_APP_CODE,
  COW_CHAIN_IDS,
  COW_NATIVE_TOKEN,
  COW_PROVIDER_NAME,
  cowQuoteClient,
  cowSupportsChain,
  cowSwapQuote,
  createCowSwapProvider,
  usdPriceImpactPct,
  type CowHook,
  type CowOrderQuote,
  type CowPartnerFee,
  type CowQuoteClient,
  type CowQuoteParams,
  type CowSwapConfig,
  type CowSwapProvider,
  type CowToken,
} from "./cow-swap"
export {
  UNISWAP_PROVIDER_NAME,
  UNISWAP_SWAP_CHAIN_IDS,
  createUniswapSwapProvider,
  uniswapRoutes,
  uniswapSwapsOn,
  type UniswapOrderQuote,
  type UniswapPool,
  type UniswapRoute,
  type UniswapSwapConfig,
  type UniswapSwapProvider,
  type UniswapToken,
} from "./uniswap"

/**
 * The swap provider of a chain: Uniswap on Ethereum Sepolia (CoW's Sepolia solvers do not quote the testnet's
 * minted tokens), CoW Protocol on the other chains it serves, none elsewhere. Sandbox has its own engine and never
 * asks.
 */
export function swapProviderFor(chainId: number): SwapProviderId | null {
  if (uniswapSwapsOn(chainId)) return "uniswap"
  if (cowSupportsChain(chainId)) return "cow-swap"
  return null
}
