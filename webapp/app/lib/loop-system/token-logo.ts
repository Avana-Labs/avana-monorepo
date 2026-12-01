import { getLocalAssetIcon } from "@/app/lib/local-asset-icons"

/**
 * Resolves a Loop token logo from the local icon set (case-insensitive). A pool pair ("USDC / USDT") resolves to its
 * first leg; an empty symbol to the USDC icon, which every Loop pool carries.
 */
export function resolveLoopTokenLogo(symbol: string): string {
  const normalized = symbol.split("/")[0]?.trim() ?? ""
  if (!normalized) return getLocalAssetIcon("USDC")
  return getLocalAssetIcon(normalized)
}
