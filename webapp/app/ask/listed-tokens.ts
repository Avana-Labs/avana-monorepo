import { createContext, useMemo } from "react"
import { usePublicRead } from "@/app/lib/convex/public-reads"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"

/** The token symbols a network lists (upper case), for an answer's token icons; null where every token keeps its icon (the Sandbox, or a list not read yet). */
export const AskAIListedTokensContext = createContext<ReadonlySet<string> | null>(null)

type ListRow = { scope?: unknown; chainId?: unknown; symbol?: unknown; name?: unknown }

/** What a token is also written as in an answer: ETH for WETH, BTC for a wrapped bitcoin. */
const ALSO_WRITTEN: Readonly<Record<string, readonly string[]>> = { WETH: ["ETH"], WBTC: ["BTC"], CBBTC: ["BTC"], TBTC: ["BTC"] }

/**
 * Every token the network's market list names (its Earn and Borrow tokens and each LP's two), so an answer draws no
 * icon for a token Avana does not list there ("SOL isn't listed" was drawn with the Solana icon). AVA is Avana's own.
 */
export function listedTokenSymbols(list: unknown, chainId: number | undefined): ReadonlySet<string> | null {
  if (!Array.isArray(list) || chainId === undefined) return null
  const symbols = new Set<string>(["AVA"])
  for (const row of list as ListRow[]) {
    if (!row || row.chainId !== chainId) continue
    const named = typeof row.symbol === "string" && row.symbol ? row.symbol : typeof row.name === "string" ? row.name : ""
    for (const part of named.replace(/\s+LPs?$/i, "").split("/")) {
      const symbol = part.trim().toUpperCase()
      if (!/^[A-Z0-9.]{2,12}$/.test(symbol)) continue
      symbols.add(symbol)
      for (const also of ALSO_WRITTEN[symbol] ?? []) symbols.add(also)
    }
  }
  return symbols.size > 1 ? symbols : null
}

/** The tokens this chain lists, from the market list the pages read; null in the Sandbox, which lists its own. */
export function useListedTokens(): ReadonlySet<string> | null {
  const mode = useNetworkMode()
  const network = mode ? networkModeFor(mode) : null
  const chainId = network?.kind === "chain" ? network.chainId : undefined
  const answer = usePublicRead("markets:listMarketSnapshots", chainId !== undefined ? {} : null)
  return useMemo(() => (answer?.status === "ready" ? listedTokenSymbols(answer.value, chainId) : null), [answer, chainId])
}
