import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { getRegistryToken } from "@/app/lib/tokens/registry"
import { EXTRA_NAMES } from "@/app/lib/markets/extra-token-names"

let names: Map<string, string> | null = null

function nameMap(): Map<string, string> {
  if (names) return names
  names = new Map(Object.entries(EXTRA_NAMES))
  for (const asset of SWAP_ASSETS) names.set(asset.symbol.toUpperCase(), asset.name)
  return names
}

/** Human name for a token symbol, or undefined when no catalog knows it. */
export function tokenDisplayName(symbol: string): string | undefined {
  const key = symbol.trim().toUpperCase()
  return nameMap().get(key) ?? getRegistryToken(key)?.name
}

/**
 * The name a market row shows for its token: the catalog's name (Aave's, e.g. "Coinbase BTC") whenever the catalog
 * knows the symbol, so a chain or listing that names a token by its ticker ("cbBTC") or differently still reads the
 * same as everywhere else; otherwise the given name, then the ticker.
 */
export function marketTokenName(symbol: string, given?: string): string {
  return tokenDisplayName(symbol) ?? (given?.trim() || symbol)
}
