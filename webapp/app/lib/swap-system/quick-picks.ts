import type { SwapAsset } from "@/app/lib/swap-system"

const QUICK_PICK_ORDER = ["ETH", "USDC", "GHO", "WBTC", "USDT", "WETH"]

/** The quick picks (Uniswap's): the common tokens this chain swaps, in a fixed order; four by default, five in the picker. */
export function quickPickAssets(assets: SwapAsset[], excludedAssetId = "", count = 4): SwapAsset[] {
  const pool = assets.filter((asset) => asset.id !== excludedAssetId)
  const ranked = QUICK_PICK_ORDER.map((symbol) => pool.find((asset) => asset.symbol === symbol)).filter(
    (asset): asset is SwapAsset => Boolean(asset),
  )
  for (const asset of pool) if (ranked.length < count && !ranked.includes(asset)) ranked.push(asset)
  return ranked.slice(0, count)
}
