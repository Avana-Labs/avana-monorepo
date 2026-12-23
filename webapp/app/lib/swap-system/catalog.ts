import { chainIds } from "@/app/lib/chains"
import type { SwapAsset, SwapPair } from "./contracts"

/** The swap chain: Ethereum on this network (its chain id from env, 1 on mainnet). */
export const SWAP_CHAIN_ID = chainIds().ethereum
export const NATIVE_GAS_RESERVE_ETH = 0.002

export const SWAP_ASSETS: SwapAsset[] = [
  {
    id: "eth",
    chainId: SWAP_CHAIN_ID,
    symbol: "ETH",
    name: "Ether",
    decimals: 18,
    assetType: "native",
    isNative: true,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 0.00001,
    maximumSwapAmount: 500,
  },
  {
    id: "usdc",
    chainId: SWAP_CHAIN_ID,
    symbol: "USDC",
    name: "USD Coin",
    decimals: 6,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 1,
    maximumSwapAmount: 1_000_000,
  },
  {
    id: "gho",
    chainId: SWAP_CHAIN_ID,
    symbol: "GHO",
    name: "GHO",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 1,
    maximumSwapAmount: 1_000_000,
  },
  {
    id: "wbtc",
    chainId: SWAP_CHAIN_ID,
    symbol: "WBTC",
    name: "Wrapped BTC",
    decimals: 8,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    // Display price comes from the live price layer; 0 means none.
    priceUsd: 0,
    minimumSwapAmount: 0.00001,
    maximumSwapAmount: 50,
  },
  {
    id: "link",
    chainId: SWAP_CHAIN_ID,
    symbol: "LINK",
    name: "ChainLink Token",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 0.01,
    maximumSwapAmount: 500_000,
  },
  {
    id: "aave",
    chainId: SWAP_CHAIN_ID,
    symbol: "AAVE",
    name: "Aave Token",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    // Display price comes from the live price layer; 0 means none.
    priceUsd: 0,
    minimumSwapAmount: 0.001,
    maximumSwapAmount: 100_000,
  },
  {
    id: "usdt",
    chainId: SWAP_CHAIN_ID,
    symbol: "USDT",
    name: "Tether USD",
    decimals: 6,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 1,
    maximumSwapAmount: 1_000_000,
  },
  {
    id: "weth",
    chainId: SWAP_CHAIN_ID,
    symbol: "WETH",
    name: "Wrapped Ether",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 0.00001,
    maximumSwapAmount: 500,
  },
  // The assets Borrow lends that the tokens above do not cover (`BORROW_ASSET_SWAP_IDS`), so Buy lists every token a
  // borrower may need (R2#15: "DAI" found nothing). A chain swaps the ones its swap contracts list (`swapPickerAssets`).
  {
    id: "dai",
    chainId: SWAP_CHAIN_ID,
    symbol: "DAI",
    name: "Dai Stablecoin",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 1,
    maximumSwapAmount: 1_000_000,
  },
  {
    id: "crvusd",
    chainId: SWAP_CHAIN_ID,
    symbol: "crvUSD",
    name: "Curve USD",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 1,
    maximumSwapAmount: 1_000_000,
  },
  {
    id: "eurc",
    chainId: SWAP_CHAIN_ID,
    symbol: "EURC",
    name: "EURC",
    decimals: 6,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 1,
    maximumSwapAmount: 1_000_000,
  },
  {
    id: "cbbtc",
    chainId: SWAP_CHAIN_ID,
    symbol: "cbBTC",
    name: "Coinbase BTC",
    decimals: 8,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: true,
    priceUsd: 0,
    minimumSwapAmount: 0.00001,
    maximumSwapAmount: 50,
  },
  {
    // Collateral surfaced by the wallet/product balance feed. Metadata-only so it resolves
    // correctly in shared dashboard tables without making WSTETH a swap route.
    id: "wsteth",
    chainId: SWAP_CHAIN_ID,
    symbol: "WSTETH",
    name: "Wrapped stETH",
    decimals: 18,
    assetType: "erc20",
    isNative: false,
    isLpToken: false,
    isSwapEnabled: false,
    priceUsd: 0,
    minimumSwapAmount: 0,
    maximumSwapAmount: 0,
  },
  {
    id: "eth-usdc-lp",
    chainId: SWAP_CHAIN_ID,
    symbol: "ETH/USDC LP",
    name: "ETH / USDC LP",
    decimals: 18,
    assetType: "lp_token",
    isNative: false,
    isLpToken: true,
    isSwapEnabled: false,
    priceUsd: 125,
    minimumSwapAmount: 0,
    maximumSwapAmount: 0,
    lpUnderlyingSymbols: ["ETH", "USDC"],
  },
]

/** The swap tokens listed for Borrow's assets only: they are not Avana's own assets, so the Sandbox seeds none of them. */
export const BORROW_ASSET_SWAP_IDS: ReadonlySet<string> = new Set(["dai", "crvusd", "eurc", "cbbtc"])

const ROUTED_ASSET_IDS = SWAP_ASSETS.filter((asset) => asset.isSwapEnabled && !asset.isLpToken).map((asset) => asset.id)

export const SWAP_PAIRS: SwapPair[] = ROUTED_ASSET_IDS.flatMap((inputAssetId) =>
  ROUTED_ASSET_IDS.filter((outputAssetId) => outputAssetId !== inputAssetId).map((outputAssetId) => ({
    id: `${inputAssetId}-${outputAssetId}`,
    chainId: SWAP_CHAIN_ID,
    inputAssetId,
    outputAssetId,
    isEnabled: true,
    provider: "CoW Protocol",
    feeBps: 30,
  })),
)

/**
 * The tokens a swap picker lists: on a chain, those its swap contracts name (native ETH aside), since a token the chain
 * does not list can never be quoted there; every one in the Sandbox (`tokens` null) or while the contracts load.
 */
export function swapPickerAssets<T extends Pick<SwapAsset, "symbol" | "isNative">>(
  assets: readonly T[],
  tokens: ReadonlyArray<{ symbol: string }> | null | undefined,
): T[] {
  if (!tokens || tokens.length === 0) return [...assets]
  const listed = new Set(tokens.map((token) => token.symbol.toUpperCase()))
  return assets.filter((asset) => asset.isNative || listed.has(asset.symbol.toUpperCase()))
}

export function getSwapAsset(assetId: string) {
  const normalized = assetId.trim().toLowerCase()
  return SWAP_ASSETS.find((asset) => asset.id.toLowerCase() === normalized)
}

export function getSwapPair(inputAssetId: string, outputAssetId: string, chainId = SWAP_CHAIN_ID) {
  return SWAP_PAIRS.find(
    (pair) => pair.chainId === chainId && pair.inputAssetId === inputAssetId && pair.outputAssetId === outputAssetId,
  )
}
