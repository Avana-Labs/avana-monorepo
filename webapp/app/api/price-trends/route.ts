import { assertSameOriginRead } from "../_lib/request-guards"
import { fetchPriceTrends } from "./fetch-price-trends"

/** The last 24 hours of every token's price, for the small graphs in the token pickers. */
export async function GET(request: Request) {
  if (!assertSameOriginRead(request)) return Response.json({ error: "forbidden" }, { status: 403 })
  const trends = await fetchPriceTrends()
  if (Object.keys(trends).length === 0) return Response.json({ error: "unavailable" }, { status: 502 })
  const cdn = "public, s-maxage=600, stale-while-revalidate=3600"
  return Response.json(trends, {
    headers: { "Cache-Control": "public, max-age=300", "CDN-Cache-Control": cdn, "Vercel-CDN-Cache-Control": cdn },
  })
}
