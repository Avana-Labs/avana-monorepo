/**
 * Readable names for pool ids that reach the UI unformatted ("uni-USDC-USDT-100", "univ4-loop-USDC-USDT",
 * "slip-USDC-USDT-cl1"): the first two upper-case token symbols in the id, as "USDC / USDT". A name that already
 * reads as a pair ("USDC / USDT", "ETH / USDC LP") is kept as given.
 */
export function readablePoolName(name: string): string {
  if (name.includes("/")) return name
  const symbols = poolSymbolsFromId(name)
  return symbols ? `${symbols[0]} / ${symbols[1]}` : name
}

/** The pair's two token symbols read out of a pool id or pair name, or null when it names no pair. */
export function poolSymbolsFromId(name: string): [string, string] | null {
  const parts = name.includes("/")
    ? name.replace(/\s*LP$/i, "").split("/").map((part) => part.trim())
    : name.split("-").filter((part) => /^[A-Za-z][A-Za-z0-9.]*$/.test(part) && part === part.toUpperCase())
  return parts.length >= 2 && parts[0] && parts[1] ? [parts[0], parts[1]] : null
}
