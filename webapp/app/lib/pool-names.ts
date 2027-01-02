import { localAssetIconOrUndefined } from "@/app/lib/local-asset-icons"

/** A pair's phone name: spaced round "/" as everywhere else ("USDC / DAI / USDT"), a weighted pool's "80/20" moved to the caption. */
export function phonePairLabel(label: string): { name: string; weights: string | null } {
  const weighted = /^(\d+\/\d+)\s+(.+)$/.exec(label)
  const name = (weighted ? weighted[2] : label).replace(/\s*\/\s*/g, " / ")
  return { name, weights: weighted ? weighted[1] : null }
}

export function readablePoolName(name: string): string {
  if (name.includes("/")) return name
  const symbols = poolSymbolsFromId(name)
  return symbols ? `${symbols[0]} / ${symbols[1]}` : name
}

/** A part of a pool id that names a token: an upper-case symbol ("WETH"), or a mixed-case one the app has an icon for ("USDe", "tBTC", "cbETH"), never a word such as "uniswap" or "v3". */
function isSymbolPart(part: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9.]*$/.test(part)) return false
  if (part === part.toUpperCase()) return true
  return /[a-z]/.test(part) && /[A-Z]/.test(part) && localAssetIconOrUndefined(part) !== undefined
}

export function poolSymbolsFromId(name: string): [string, string] | null {
  const parts = name.includes("/")
    ? name.replace(/\s*LP$/i, "").split("/").map((part) => part.trim())
    : name.split("-").filter(isSymbolPart)
  return parts.length >= 2 && parts[0] && parts[1] ? [parts[0], parts[1]] : null
}
