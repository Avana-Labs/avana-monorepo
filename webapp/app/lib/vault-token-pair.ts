/** A vault share token's pair, read from its symbol: "avuni-v2-WBTC-USDC-F" → ["WBTC", "USDC"]; anything else → null.
    A venue or kind part before the pair ("v2", "loop") is all lower case; a token symbol has a capital ("cbBTC"), so the pair is never read as "v2/WBTC" or "loop/USDC". */
export function vaultTokenPair(symbol: string): [string, string] | null {
  const token = "([A-Za-z0-9.]*[A-Z][A-Za-z0-9.]*)"
  const match = symbol.match(new RegExp(`^av[a-z0-9]*-(?:[a-z][a-z0-9]*-)*${token}-${token}(?:-|$)`))
  return match ? [match[1]!, match[2]!] : null
}
