import { NextResponse } from "next/server"
import { assertSameOriginRead } from "../_lib/request-guards"
import { buildSearchIndex } from "@/app/lib/search/search-index-server"
import { isNetworkModeDeployed, parseNetworkMode } from "@/app/lib/network-mode/modes"
import { readNetworkMode, withNetworkMode } from "@/app/lib/network-mode/server"

const MAX_AGE_SECONDS = 30

/**
 * The header search's pools, borrowable assets and Lend markets (`search-index-server.ts`). Same-origin reads only.
 * The client names its tab's network (`?network=`): the session cookie is shared by every tab, so a background tab's
 * read could otherwise carry another tab's network. The network in the address also keeps the browser's short cache
 * to one copy per network.
 */
export async function GET(request: Request) {
  if (!assertSameOriginRead(request)) {
    return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  }
  const named = parseNetworkMode(new URL(request.url).searchParams.get("network"))
  const mode = named && isNetworkModeDeployed(named) ? named : null
  const index = mode && (await readNetworkMode()) !== null ? await withNetworkMode(mode, buildSearchIndex) : await buildSearchIndex()
  return NextResponse.json(index, {
    headers: { "Cache-Control": mode ? `private, max-age=${MAX_AGE_SECONDS}` : "no-store" },
  })
}
