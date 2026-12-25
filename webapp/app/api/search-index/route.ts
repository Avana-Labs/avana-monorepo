import { NextResponse } from "next/server"
import { assertSameOriginRead } from "../_lib/request-guards"
import { buildSearchIndex } from "@/app/lib/search/search-index-server"
import { isNetworkModeDeployed, parseNetworkMode } from "@/app/lib/network-mode/modes"
import { readNetworkMode, withNetworkMode } from "@/app/lib/network-mode/server"

/** The CDN keeps one copy per network for every visitor, so the index is built about once a minute, not once per reader. */
const CDN_CACHE = "public, s-maxage=60, stale-while-revalidate=300"
const SHARED_CACHE = { "Cache-Control": "public, max-age=30", "CDN-Cache-Control": CDN_CACHE, "Vercel-CDN-Cache-Control": CDN_CACHE }

/**
 * The header search's pools, borrowable assets and Lend markets (`search-index-server.ts`). Same-origin reads only.
 * The client names its tab's network (`?network=`): the session cookie is shared by every tab, so a background tab's
 * read could otherwise carry another tab's network. It holds no viewer's data, so a read that names its network is
 * shared by the browser and the CDN, one copy per address; one that leaves it to the cookie, or that came back with a
 * list missing (a failed read is left empty, `buildSearchIndex`), is never kept for anyone else.
 */
export async function GET(request: Request) {
  if (!assertSameOriginRead(request)) {
    return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  }
  const named = parseNetworkMode(new URL(request.url).searchParams.get("network"))
  const mode = named && isNetworkModeDeployed(named) ? named : null
  const index = mode && (await readNetworkMode()) !== null ? await withNetworkMode(mode, buildSearchIndex) : await buildSearchIndex()
  const whole = [index.pools, index.assets, index.lendMarkets, index.loopMarkets].every((list) => list.length > 0)
  return NextResponse.json(index, { headers: mode && whole ? SHARED_CACHE : { "Cache-Control": "no-store" } })
}
