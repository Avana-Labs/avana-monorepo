import { NextResponse } from "next/server"
import { PRICE_CHART_MAX_SERIES, PRICE_CHART_RANGES, chartCoin, type PriceChartRange } from "@/convex/lib/askAI/priceChart"
import { assertSameOriginRead } from "../_lib/request-guards"
import { fetchAskPriceChart } from "./fetch-ask-price-chart"

const CDN_CACHE = "public, s-maxage=300, stale-while-revalidate=900"
const SHARED_CACHE = { "Cache-Control": "public, max-age=60", "CDN-Cache-Control": CDN_CACHE, "Vercel-CDN-Cache-Control": CDN_CACHE }
const NO_STORE = { "Cache-Control": "no-store" }

/**
 * The price lines of an Ask AI price chart at another range ("ETH price" shown at 30D, its 7D tab pressed): only the
 * tokens Ask AI charts, at most three, same-origin reads only. 404 when any line is not there, so the tab is dropped.
 */
export async function GET(request: Request) {
  if (!assertSameOriginRead(request)) return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  const params = new URL(request.url).searchParams
  const range = params.get("range") ?? ""
  const coins = (params.get("symbols") ?? "").split(",").map((symbol) => chartCoin(symbol.trim()))
  if (!(PRICE_CHART_RANGES as readonly string[]).includes(range) || !coins.length || coins.length > PRICE_CHART_MAX_SERIES || coins.some((coin) => !coin))
    return NextResponse.json({ error: "bad request" }, { status: 400 })
  try {
    const series = await Promise.all(
      coins.map(async (coin) => ({ symbol: coin!.symbol, coingeckoId: coin!.coingeckoId, points: await fetchAskPriceChart(coin!.coingeckoId, range as PriceChartRange), source: "DefiLlama" })),
    )
    return NextResponse.json({ range, series }, { headers: SHARED_CACHE })
  } catch {
    return NextResponse.json({ error: "no history" }, { status: 404, headers: NO_STORE })
  }
}
