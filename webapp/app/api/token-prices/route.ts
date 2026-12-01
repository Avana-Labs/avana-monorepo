import { assertSameOriginRead } from "../_lib/request-guards"

/**
 * Live token prices for the in-browser Sandbox engine: a cached same-origin proxy for
 * DefiLlama's current-prices endpoint (the engine's `prices.refreshPrices` calls this).
 */
export const revalidate = 60

const ID_PATTERN = /^[a-z0-9-]+:[A-Za-z0-9-]+(,[a-z0-9-]+:[A-Za-z0-9-]+){0,99}$/

export async function GET(req: Request) {
  // Same-origin only: the Sandbox engine in this app's pages is the one caller.
  if (!assertSameOriginRead(req)) return Response.json({ error: "forbidden" }, { status: 403 })
  const ids = new URL(req.url).searchParams.get("ids") ?? ""
  if (!ID_PATTERN.test(ids)) return Response.json({ error: "invalid ids" }, { status: 400 })
  const res = await fetch(`https://coins.llama.fi/prices/current/${encodeURIComponent(ids)}`, {
    next: { revalidate: 60 },
  })
  if (!res.ok) return Response.json({ error: `upstream ${res.status}` }, { status: 502 })
  return Response.json(await res.json(), { headers: { "Cache-Control": "public, max-age=60" } })
}
