import { registryStockPriceIds } from "@sandbox/app/lib/tokens/registry"

/** Live tokenized-stock quotes, `{ TICKER: priceUsd }`: keyless Yahoo Finance, or Finnhub when `STOCK_PRICE_API_KEY` is set. */
export const REVALIDATE_SECONDS = 5 * 60

const TICKERS = [...new Set(Object.values(registryStockPriceIds()))].map((ticker) => ticker.toUpperCase())

async function fetchFromYahoo(): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  await Promise.all(
    TICKERS.map(async (ticker) => {
      try {
        const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1d`, {
          headers: { "User-Agent": "Mozilla/5.0" },
          cache: "force-cache",
          next: { revalidate: REVALIDATE_SECONDS },
        })
        if (!res.ok) return
        const data = (await res.json()) as {
          chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> }
        }
        const price = data.chart?.result?.[0]?.meta?.regularMarketPrice
        if (typeof price === "number" && Number.isFinite(price) && price > 0) out[ticker] = price
      } catch {
        // Skip this symbol; the client falls back to the fixture for it.
      }
    }),
  )
  return out
}

async function fetchFromFinnhub(apiKey: string): Promise<Record<string, number>> {
  // Finnhub free tier quotes one symbol per request; a handful of stocks stays well under the limit.
  const out: Record<string, number> = {}
  await Promise.all(
    TICKERS.map(async (ticker) => {
      try {
        const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${ticker}&token=${apiKey}`, {
          cache: "force-cache",
          next: { revalidate: REVALIDATE_SECONDS },
        })
        if (!res.ok) return
        const data = (await res.json()) as { c?: number }
        if (typeof data.c === "number" && Number.isFinite(data.c) && data.c > 0) out[ticker] = data.c
      } catch {
        // Skip this symbol; the client falls back to the fixture for it.
      }
    }),
  )
  return out
}


export async function fetchStockTickerPrices(): Promise<Record<string, number>> {
  const apiKey = process.env.STOCK_PRICE_API_KEY
  return apiKey ? fetchFromFinnhub(apiKey) : fetchFromYahoo()
}
