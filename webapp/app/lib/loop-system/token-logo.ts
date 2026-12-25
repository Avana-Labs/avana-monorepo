import { getLocalAssetIcon } from "@/app/lib/local-asset-icons"

export function resolveLoopTokenLogo(symbol: string): string {
  const normalized = symbol.split("/")[0]?.trim() ?? ""
  if (!normalized) return getLocalAssetIcon("USDC")
  return getLocalAssetIcon(normalized)
}
