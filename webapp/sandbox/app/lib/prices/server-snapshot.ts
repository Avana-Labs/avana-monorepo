import "server-only"
import { api } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { TOKEN_LLAMA_IDS, isPlausibleTokenPrice, PRICE_MIN_CONFIDENCE } from "@sandbox/app/lib/sandbox-engine/prices"
import { withPriceAliases } from "@sandbox/app/lib/prices/price-aliases"
import { publicConvexClient } from "@sandbox/app/lib/convex/server-client"
import { reportServerFetchFailure } from "@sandbox/app/lib/detail-page/report-server-fetch-failure"
import { validatedConvexPriceMap } from "@/app/lib/prices/validated-convex-price"

const LIVE_TIMEOUT_MS = 1_500

type LlamaCoins = { coins: Record<string, { price: number; confidence?: number }> }

/**
 * Live token prices from DefiLlama — the same source, validation and aliases (WETH as ETH) the
 * in-browser engine uses — so server-rendered values match what the browser shows once it is running.
 */
export async function fetchLiveTokenPrices(): Promise<Record<string, number> | null> {
  const entries = Object.entries(TOKEN_LLAMA_IDS)
  const ids = entries.map(([, id]) => id).join(",")
  const res = await fetch(`https://coins.llama.fi/prices/current/${encodeURIComponent(ids)}`, {
    signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
    next: { revalidate: 60 },
  })
  if (!res.ok) return null
  const { coins } = (await res.json()) as LlamaCoins
  const prices: Record<string, number> = {}
  for (const [symbol, llamaId] of entries) {
    const coin = coins[llamaId]
    if (!coin || !isPlausibleTokenPrice(symbol, coin.price)) continue
    if (typeof coin.confidence === "number" && coin.confidence < PRICE_MIN_CONFIDENCE) continue
    prices[symbol.toLowerCase()] = coin.price
  }
  return Object.keys(prices).length > 0 ? withPriceAliases(prices) : null
}

/** Live prices, falling back to the captured market snapshot when the provider is unreachable. */
export async function fetchTokenPrices(): Promise<Record<string, number> | null> {
  try {
    const live = await fetchLiveTokenPrices()
    if (live) return live
  } catch (error) {
    reportServerFetchFailure("fetchLiveTokenPrices", error)
  }
  const client = publicConvexClient()
  if (!client) return null
  try {
    const snapshot = await client.query(api.prices.getPriceSnapshot, {})
    const rows = snapshot?.prices
    if (!rows || rows.length === 0) return null
    const map = validatedConvexPriceMap(rows)
    return Object.keys(map).length > 0 ? map : null
  } catch (error) {
    reportServerFetchFailure("fetchTokenPrices", error)
    return null
  }
}
