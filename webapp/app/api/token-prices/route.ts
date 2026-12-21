import { cacheLife } from "next/cache"
import { assertSameOriginRead } from "../_lib/request-guards"

/**
 * Live token prices for the in-browser Sandbox engine: a cached same-origin proxy for
 * DefiLlama's current-prices endpoint (the engine's `prices.refreshPrices` calls this).
 */
const ID_PATTERN = /^[a-z0-9-]+:[A-Za-z0-9-]+(,[a-z0-9-]+:[A-Za-z0-9-]+){0,99}$/

/** One upstream read per id list per minute, shared by every visitor. */
async function fetchCurrentPrices(ids: string): Promise<{ status: number; body: unknown }> {
  "use cache"
  cacheLife("minutes")
  const res = await fetch(`https://coins.llama.fi/prices/current/${encodeURIComponent(ids)}`)
  if (!res.ok) return { status: 502, body: { error: `upstream ${res.status}` } }
  return { status: 200, body: await res.json() }
}

export async function GET(req: Request) {
  // Same-origin only: the Sandbox engine in this app's pages is the one caller.
  if (!assertSameOriginRead(req)) return Response.json({ error: "forbidden" }, { status: 403 })
  const ids = new URL(req.url).searchParams.get("ids") ?? ""
  if (!ID_PATTERN.test(ids)) return Response.json({ error: "invalid ids" }, { status: 400 })
  const { status, body } = await fetchCurrentPrices(ids)
  if (status !== 200) return Response.json(body, { status })
  // The CDN keeps one copy per id list for every visitor, so the function runs about once a minute, not once per load.
  const cdn = "public, s-maxage=60, stale-while-revalidate=300"
  return Response.json(body, {
    headers: { "Cache-Control": "public, max-age=60", "CDN-Cache-Control": cdn, "Vercel-CDN-Cache-Control": cdn },
  })
}
