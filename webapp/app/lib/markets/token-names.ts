import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { getRegistryToken } from "@/app/lib/tokens/registry"
import { EXTRA_NAMES } from "@/app/lib/markets/extra-token-names"

let names: Map<string, string> | null = null

function nameMap(): Map<string, string> {
  if (names) return names
  // The app's one naming ("Coinbase ETH") wins; the swap catalog only names tokens it leaves out.
  names = new Map(SWAP_ASSETS.map((asset) => [asset.symbol.toUpperCase(), asset.name]))
  for (const [symbol, name] of Object.entries(EXTRA_NAMES)) names.set(symbol, name)
  return names
}

export function tokenDisplayName(symbol: string): string | undefined {
  const key = symbol.trim().toUpperCase()
  return nameMap().get(key) ?? getRegistryToken(key)?.name
}

/** "Coinbase BTC") whenever the catalog knows the symbol, so a chain or listing that names a token by its ticker ("cbBTC") or differently still reads the same as everywhere else; otherwise the given name, then the ticker. */
export function marketTokenName(symbol: string, given?: string): string {
  return tokenDisplayName(symbol) ?? (given?.trim() || symbol)
}

/** A row's token name: the catalog's name when the given one is only the ticker ("USDC" reads "USD Coin"), else the given name. */
export function tokenRowName(name: string, symbol: string): string {
  const given = name.trim()
  if (given && given.toUpperCase() !== symbol.trim().toUpperCase()) return given
  return tokenDisplayName(symbol) ?? (given || symbol)
}

/** True when the shown name is the ticker again ("GHO" / "GHO"), so the row prints the token once. */
export function nameRepeatsTicker(name: string, ticker: string): boolean {
  return name.trim().toUpperCase() === ticker.trim().toUpperCase()
}
