import { cacheLife } from "next/cache"
import { fetchLlamaChart, type PriceChartPoint, type PriceChartRange } from "@/convex/lib/askAI/priceChart"

/**
 * One token's price line over a range, the points Ask AI's price chart draws, shared by every visitor for a few
 * minutes. It throws when there is too little to draw, so a miss is never kept.
 */
export async function fetchAskPriceChart(coingeckoId: string, range: PriceChartRange): Promise<PriceChartPoint[]> {
  "use cache"
  cacheLife({ stale: 300, revalidate: 600, expire: 3600 })
  const points = await fetchLlamaChart(coingeckoId, range)
  if (points.length < 2) throw new Error("no history")
  return points
}
