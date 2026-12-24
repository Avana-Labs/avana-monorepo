import { cacheLife } from "next/cache"
import { PRICE_ALIASES } from "@sandbox/app/lib/prices/price-aliases"
import { registryStockPriceIds } from "@sandbox/app/lib/tokens/registry"

/** A token's last 24 hours (a stock's last trading day of hours), oldest first, keyed by lowercase symbol. */
export type PriceTrends = Record<string, number[]>

const POINTS = 25
/** DefiLlama answers at most 500 points a request: 20 tokens of 25. */
const TOKENS_PER_REQUEST = 20
/** A line that starts later than this after the day began is not a day's change, so it is not drawn. */
const LATE_START_SECONDS = 3 * 3_600
/** A 6.5-hour trading day in 30-minute steps, and the step before it. */
const STOCK_POINTS = 14

type LlamaChart = { coins?: Record<string, { prices?: Array<{ timestamp?: number; price?: number }> }> }
type YahooChart = {
  chart?: { result?: Array<{ indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> }
}

/** Six significant digits: plenty for a small line, and a third of the bytes. */
const compact = (value: number) => Number(value.toPrecision(6))

async function tokenTrends(): Promise<PriceTrends> {
  const { TOKEN_LLAMA_IDS, isPlausibleTokenPrice } = await import("@sandbox/app/lib/sandbox-engine/prices")
  const entries = Object.entries(TOKEN_LLAMA_IDS)
  const start = Math.floor(Date.now() / 1000) - 86_400
  const batches: Array<typeof entries> = []
  for (let at = 0; at < entries.length; at += TOKENS_PER_REQUEST) batches.push(entries.slice(at, at + TOKENS_PER_REQUEST))
  const out: PriceTrends = {}
  await Promise.all(
    batches.map(async (batch) => {
      const ids = batch.map(([, id]) => id).join(",")
      const res = await fetch(`https://coins.llama.fi/chart/${ids}?start=${start}&span=${POINTS}&period=1h`).catch(() => null)
      if (!res?.ok) return
      const { coins } = (await res.json()) as LlamaChart
      for (const [symbol, id] of batch) {
        const prices = coins?.[id]?.prices ?? []
        if ((prices[0]?.timestamp ?? Infinity) > start + LATE_START_SECONDS) continue
        const points = prices.flatMap(({ price }) =>
          price !== undefined && isPlausibleTokenPrice(symbol, price) ? [compact(price)] : [],
        )
        if (points.length >= 2) out[symbol] = points
      }
    }),
  )
  for (const [alias, target] of PRICE_ALIASES) if (out[target]) out[alias] = out[target]
  return out
}

/** Stocks have no DefiLlama quote: their last trading day from the source /api/stock-prices reads. */
async function stockTrends(): Promise<PriceTrends> {
  const out: PriceTrends = {}
  await Promise.all(
    Object.entries(registryStockPriceIds()).map(async ([symbol, stockId]) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${stockId.toUpperCase()}?interval=30m&range=2d`
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } }).catch(() => null)
      if (!res?.ok) return
      const day = ((await res.json()) as YahooChart).chart?.result?.[0]
      const points = (day?.indicators?.quote?.[0]?.close ?? []).flatMap((price) =>
        typeof price === "number" && Number.isFinite(price) && price > 0 ? [compact(price)] : [],
      )
      if (points.length >= 2) out[symbol.toLowerCase()] = points.slice(-STOCK_POINTS)
    }),
  )
  return out
}

/** One upstream read every ten minutes, shared by every visitor. */
export async function fetchPriceTrends(): Promise<PriceTrends> {
  "use cache"
  cacheLife({ stale: 300, revalidate: 600, expire: 3600 })
  const [tokens, stocks] = await Promise.all([tokenTrends(), stockTrends()])
  return { ...stocks, ...tokens }
}
