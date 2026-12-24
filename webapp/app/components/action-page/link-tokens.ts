import { getTokenIconMeta } from "@/app/lib/token-icons"

/** A token's display symbol ("crvusd" → "crvUSD") when the app knows the token, else undefined: never a guess. */
export function knownTokenSymbol(slug: string): string | undefined {
  if (!slug) return undefined
  const meta = getTokenIconMeta(slug)
  return meta.iconUrl ? meta.symbol : undefined
}

/**
 * A Loop market's pair and debt from its id ("eth-gho--gho"), each when its tokens are known. A Sepolia market's
 * address names its debt only ("sepolia-market-3-105--usdc"): its debt pill still fills in (22 Dec QA: blank pills).
 */
export function loopTokensOfId(id: string): { pair: [string, string] | null; debt: string | undefined } {
  const at = id.lastIndexOf("--")
  if (at <= 0) return { pair: null, debt: undefined }
  const parts = id.slice(0, at).split("-").map(knownTokenSymbol)
  const debt = knownTokenSymbol(id.slice(at + 2))
  const [first, second] = parts
  return { pair: parts.length === 2 && first && second ? [first, second] : null, debt }
}
