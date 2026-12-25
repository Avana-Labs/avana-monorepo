import { getTokenIconMeta } from "@/app/lib/token-icons"

/** A token's display symbol ("crvusd" → "crvUSD") when the app knows the token, else undefined: never a guess. */
export function knownTokenSymbol(slug: string): string | undefined {
  if (!slug) return undefined
  const meta = getTokenIconMeta(slug)
  return meta.iconUrl ? meta.symbol : undefined
}

export function loopTokensOfId(id: string): { pair: [string, string] | null; debt: string | undefined } {
  const at = id.lastIndexOf("--")
  if (at <= 0) return { pair: null, debt: undefined }
  const parts = id.slice(0, at).split("-").map(knownTokenSymbol)
  const debt = knownTokenSymbol(id.slice(at + 2))
  const [first, second] = parts
  return { pair: parts.length === 2 && first && second ? [first, second] : null, debt }
}
