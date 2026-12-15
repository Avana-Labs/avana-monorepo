import type { SwapAsset } from "@/app/lib/swap-system"

const QUICK_PICK_ORDER = ["ETH", "USDC", "GHO", "WBTC", "USDT", "WETH"]

/** The four chips over the list (Uniswap's quick picks): the common tokens this chain swaps, in a fixed order. */
export function quickPickAssets(assets: SwapAsset[], excludedAssetId = ""): SwapAsset[] {
  const pool = assets.filter((asset) => asset.id !== excludedAssetId)
  const ranked = QUICK_PICK_ORDER.map((symbol) => pool.find((asset) => asset.symbol === symbol)).filter(
    (asset): asset is SwapAsset => Boolean(asset),
  )
  for (const asset of pool) if (ranked.length < 4 && !ranked.includes(asset)) ranked.push(asset)
  return ranked.slice(0, 4)
}
