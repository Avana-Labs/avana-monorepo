import { SWAP_ASSETS } from "./catalog"

/** The decimal places a token holds, by its symbol ("USDC" 6, "WBTC" 8), where the catalog lists it; an LP or an unknown token gives undefined. */
export function tokenDecimalsOf(symbol: string | undefined): number | undefined {
  const wanted = symbol?.trim().toLowerCase()
  if (!wanted) return undefined
  return SWAP_ASSETS.find((asset) => !asset.isLpToken && asset.symbol.toLowerCase() === wanted)?.decimals
}
