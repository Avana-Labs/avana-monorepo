import { cowSupportsChain } from "./cow-swap"
import type { SwapProviderId } from "./types"
import { uniswapSwapsOn } from "./uniswap"

export type { SwapProviderId } from "./types"
export {
  COW_CHAIN_IDS,
  COW_NATIVE_TOKEN,
  cowSupportsChain,
  createCowSwapProvider,
  usdPriceImpactPct,
  type CowQuoteClient,
  type CowQuoteParams,
  type CowSwapConfig,
  type CowToken,
} from "./cow-swap"
export {
  UNISWAP_PROVIDER_NAME,
  createUniswapSwapProvider,
  uniswapRoutes,
  uniswapSwapsOn,
  type UniswapPool,
  type UniswapSwapConfig,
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
