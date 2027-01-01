/**
 * The single Avana swap-quote engine. Pure (no Convex/browser imports) so it is the ONE
 * implementation shared by the authoritative server (convex/sandbox/swap.ts getQuote +
 * recordSwap) and the client demo provider (app/lib/swap-system/quote-provider.ts). The
 * server owns the engine; the client never computes a swap with a separate formula.
 *
 * Math (unchanged from the original client MockSwapProvider):
 *   amountUsd   = inputAmount × inputPriceUsd
 *   gross       = amountUsd / outputPriceUsd
 *   fee         = gross × feeBps/10_000
 *   impact      = tiered by amountUsd (0.02 / 0.05 / 0.15 / 0.5 %) × multiplier, about a deep CoW batch
 *   estOutput   = max(0, gross − fee − gross×impact/100)
 *   minOutput   = estOutput × (1 − slippageBps/10_000)
 */

/** Avana's stated swap fee (`frontendFeeBps("swap")`): the review, the receipt and Sepolia all show 10 bps. */
export const SWAP_FEE_BPS = 10
export const SWAP_PROVIDER = "CoW Protocol"
export const SWAP_CHAIN_ID = 1
export const SWAP_QUOTE_TTL_MS = 120_000
export const SWAP_NETWORK_FEE_USD = 0.24

export type SwapEngineAsset = { id: string; symbol: string; isLpToken: boolean; isSwapEnabled: boolean }

/**
 * Server-side mirror of the swappable catalog (app/lib/swap-system/catalog.ts SWAP_ASSETS).
 * Only the fields the engine needs — parity with the client list is asserted by
 * convex/swap-catalog-parity.test.ts so the two can't drift.
 */
export const SWAP_ENGINE_ASSETS: readonly SwapEngineAsset[] = [
  { id: "eth", symbol: "ETH", isLpToken: false, isSwapEnabled: true },
  { id: "usdc", symbol: "USDC", isLpToken: false, isSwapEnabled: true },
  { id: "gho", symbol: "GHO", isLpToken: false, isSwapEnabled: true },
  { id: "wbtc", symbol: "WBTC", isLpToken: false, isSwapEnabled: true },
  { id: "link", symbol: "LINK", isLpToken: false, isSwapEnabled: true },
  { id: "aave", symbol: "AAVE", isLpToken: false, isSwapEnabled: true },
  { id: "usdt", symbol: "USDT", isLpToken: false, isSwapEnabled: true },
  { id: "weth", symbol: "WETH", isLpToken: false, isSwapEnabled: true },
  // The Borrow assets the tokens above do not cover.
  { id: "dai", symbol: "DAI", isLpToken: false, isSwapEnabled: true },
  { id: "crvusd", symbol: "crvUSD", isLpToken: false, isSwapEnabled: true },
  { id: "eurc", symbol: "EURC", isLpToken: false, isSwapEnabled: true },
  { id: "cbbtc", symbol: "cbBTC", isLpToken: false, isSwapEnabled: true },
  // The wallet's other tokens and Sepolia's routed ones.
  { id: "uni", symbol: "UNI", isLpToken: false, isSwapEnabled: true },
  { id: "cbeth", symbol: "cbETH", isLpToken: false, isSwapEnabled: true },
  { id: "reth", symbol: "rETH", isLpToken: false, isSwapEnabled: true },
  { id: "tbtc", symbol: "tBTC", isLpToken: false, isSwapEnabled: true },
  { id: "usde", symbol: "USDe", isLpToken: false, isSwapEnabled: true },
  { id: "usds", symbol: "USDS", isLpToken: false, isSwapEnabled: true },
  { id: "arb", symbol: "ARB", isLpToken: false, isSwapEnabled: true },
  { id: "steth", symbol: "stETH", isLpToken: false, isSwapEnabled: true },
  { id: "frxusd", symbol: "frxUSD", isLpToken: false, isSwapEnabled: true },
  { id: "aapl", symbol: "AAPL", isLpToken: false, isSwapEnabled: true },
  { id: "nvda", symbol: "NVDA", isLpToken: false, isSwapEnabled: true },
  { id: "wsteth", symbol: "wstETH", isLpToken: false, isSwapEnabled: true },
  // The Sandbox's other Earn assets.
  { id: "usdg", symbol: "USDG", isLpToken: false, isSwapEnabled: true },
  { id: "rlusd", symbol: "RLUSD", isLpToken: false, isSwapEnabled: true },
  { id: "weeth", symbol: "weETH", isLpToken: false, isSwapEnabled: true },
  { id: "btc", symbol: "BTC", isLpToken: false, isSwapEnabled: true },
  { id: "crv", symbol: "CRV", isLpToken: false, isSwapEnabled: true },
  { id: "ldo", symbol: "LDO", isLpToken: false, isSwapEnabled: true },
  { id: "bal", symbol: "BAL", isLpToken: false, isSwapEnabled: true },
  { id: "gno", symbol: "GNO", isLpToken: false, isSwapEnabled: true },
  { id: "aero", symbol: "AERO", isLpToken: false, isSwapEnabled: true },
  { id: "op", symbol: "OP", isLpToken: false, isSwapEnabled: true },
  { id: "spcx", symbol: "SPCX", isLpToken: false, isSwapEnabled: true },
  { id: "meta", symbol: "META", isLpToken: false, isSwapEnabled: true },
  { id: "googl", symbol: "GOOGL", isLpToken: false, isSwapEnabled: true },
  { id: "tsla", symbol: "TSLA", isLpToken: false, isSwapEnabled: true },
  { id: "eth-usdc-lp", symbol: "ETH/USDC LP", isLpToken: true, isSwapEnabled: false },
]

export function getSwapEngineAsset(assetId: string): SwapEngineAsset | undefined {
  return SWAP_ENGINE_ASSETS.find((asset) => asset.id === assetId)
}

/** A pair is routable when both legs are swap-enabled non-LP assets and differ. */
export function isSwapPairRoutable(inputAssetId: string, outputAssetId: string): boolean {
  const input = getSwapEngineAsset(inputAssetId)
  const output = getSwapEngineAsset(outputAssetId)
  return Boolean(
    input &&
    output &&
    input.id !== output.id &&
    input.isSwapEnabled &&
    output.isSwapEnabled &&
    !input.isLpToken &&
    !output.isLpToken,
  )
}

export function swapPriceImpactPct(amountUsd: number, multiplier = 1): number {
  if (amountUsd <= 1_000) return 0.02 * multiplier
  if (amountUsd <= 10_000) return 0.05 * multiplier
  if (amountUsd <= 100_000) return 0.15 * multiplier
  return 0.5 * multiplier
}

/** ETH and WETH are the same asset: a swap between them is a 1:1 wrap or unwrap, never a pool trade. */
export function isWrapPair(inputSymbol: string, outputSymbol: string): boolean {
  const pair = [inputSymbol.toUpperCase(), outputSymbol.toUpperCase()].sort().join("/")
  return pair === "ETH/WETH"
}

export type SwapQuoteMathInput = {
  /** A wrap or unwrap (ETH <-> WETH): 1:1, no fee, no price impact. */
  wrap?: boolean
  inputAmount: number
  inputPriceUsd: number
  outputPriceUsd: number
  slippageBps: number
  feeBps?: number
  priceImpactMultiplier?: number
  networkFeeUsd?: number
}

export type SwapQuoteMath = {
  amountUsd: number
  grossOutputAmount: number
  feeAmount: number
  feeBps: number
  priceImpactPct: number
  estimatedOutputAmount: number
  minimumOutputAmount: number
  exchangeRate: number
  networkFeeUsd: number
}

/** The authoritative swap computation. Callers supply the resolved leg prices. */
export function computeSwapQuoteMath(input: SwapQuoteMathInput): SwapQuoteMath {
  if (input.wrap) {
    const amount = Math.max(0, input.inputAmount)
    return {
      amountUsd: amount * input.inputPriceUsd,
      grossOutputAmount: amount,
      feeAmount: 0,
      feeBps: 0,
      priceImpactPct: 0,
      estimatedOutputAmount: amount,
      minimumOutputAmount: amount,
      exchangeRate: amount > 0 ? 1 : 0,
      networkFeeUsd: input.networkFeeUsd ?? SWAP_NETWORK_FEE_USD,
    }
  }
  const feeBps = input.feeBps ?? SWAP_FEE_BPS
  const networkFeeUsd = input.networkFeeUsd ?? SWAP_NETWORK_FEE_USD
  const amountUsd = input.inputAmount * input.inputPriceUsd
  const grossOutputAmount = input.outputPriceUsd > 0 ? amountUsd / input.outputPriceUsd : 0
  const feeAmount = grossOutputAmount * (feeBps / 10_000)
  const priceImpactPct = swapPriceImpactPct(amountUsd, input.priceImpactMultiplier ?? 1)
  const impactAmount = grossOutputAmount * (priceImpactPct / 100)
  const estimatedOutputAmount = Math.max(0, grossOutputAmount - feeAmount - impactAmount)
  const minimumOutputAmount = estimatedOutputAmount * (1 - input.slippageBps / 10_000)
  const exchangeRate = input.inputAmount > 0 ? estimatedOutputAmount / input.inputAmount : 0
  return {
    amountUsd,
    grossOutputAmount,
    feeAmount,
    feeBps,
    priceImpactPct,
    estimatedOutputAmount,
    minimumOutputAmount,
    exchangeRate,
    networkFeeUsd,
  }
}
