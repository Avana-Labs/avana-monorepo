import { asksUtilizationChart, chartRangeFromPrompt, type PriceChartRange } from "@/convex/lib/askAI/priceChart"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

export type UtilizationPageChart = {
  metric: "utilization"
  symbol: string
  range: PriceChartRange
  points: { t: number; v: number }[]
}

/** Names a question uses for a wrapped token's market ("ETH utilization" is WETH's). */
const ALIASES: Record<string, string> = { eth: "weth", ether: "weth", ethereum: "weth", btc: "wbtc", bitcoin: "wbtc" }

/** The Earn markets of a network, by the last part of their address ("usdc" for /earn/sepolia/usdc). */
async function earnTokens(mode: NetworkModeId): Promise<Set<string>> {
  const entries =
    mode === "sandbox"
      ? (await import("@/app/lib/market-address/sandbox-addresses")).SANDBOX_MARKET_ADDRESSES
      : mode === "ethereum-sepolia"
        ? (await import("@/app/lib/market-address/sepolia-addresses")).SEPOLIA_MARKET_ADDRESSES
        : []
  return new Set(entries.filter((entry) => entry.kind === "earn").map((entry) => entry.path.split("/").at(-1)!))
}

/** The first Earn market a question names, in its own order: "compare DAI and USDC utilization" is DAI's. */
export function namedEarnToken(prompt: string, tokens: ReadonlySet<string>): string | null {
  for (const match of prompt.toLowerCase().matchAll(/[a-z][a-z0-9.]{1,15}/g)) {
    const word = ALIASES[match[0]] ?? match[0]
    if (tokens.has(word)) return word
  }
  return null
}

/**
 * "Chart USDC utilization over 30 days": the line the market's Earn page draws, read from this network, to send with
 * the question. Null for any other question, or when the market or its history is not there.
 */
export async function utilizationPageChart(
  prompt: string,
  mode: NetworkModeId | null,
  read: typeof fetch = fetch,
): Promise<UtilizationPageChart | null> {
  if (!mode || !asksUtilizationChart(prompt)) return null
  const token = namedEarnToken(prompt, await earnTokens(mode))
  if (!token) return null
  const range = chartRangeFromPrompt(prompt)
  const query = new URLSearchParams({ network: mode, token, range })
  try {
    const response = await read(`/api/ask-utilization?${query}`)
    if (!response.ok) return null
    const body = (await response.json()) as { symbol?: unknown; points?: unknown }
    const points = Array.isArray(body.points)
      ? (body.points as { t: unknown; v: unknown }[]).filter(
          (point): point is { t: number; v: number } => typeof point?.t === "number" && typeof point?.v === "number",
        )
      : []
    if (typeof body.symbol !== "string" || points.length < 2) return null
    return { metric: "utilization", symbol: body.symbol, range, points }
  } catch {
    return null
  }
}
