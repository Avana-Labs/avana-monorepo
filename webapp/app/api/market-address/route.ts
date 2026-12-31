import { NextResponse } from "next/server"
import { assertSameOriginRead } from "../_lib/request-guards"
import { lookUpMarketAddress } from "@/app/lib/market-address/server"
import type { MarketAddressKind } from "@/app/lib/market-address/book"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import { withNetworkMode } from "@/app/lib/network-mode/server"

const KINDS: ReadonlySet<string> = new Set<MarketAddressKind>(["earn", "asset", "pool", "loop"])

/**
 * Whether Sepolia lists a market at an address the app does not ship with (`sepoliaAddressToLookUp`): the proxy asks
 * before the page renders, so an address with no market gets the 404 page with its 404 status. 503 when the chain's
 * lists cannot be read: the page then answers for itself.
 */
export async function GET(request: Request) {
  if (!assertSameOriginRead(request)) {
    return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  }
  const params = new URL(request.url).searchParams
  const kind = params.get("kind") ?? ""
  const path = params.get("path") ?? ""
  if (!KINDS.has(kind) || !path.startsWith("/")) return NextResponse.json({ error: "bad request" }, { status: 400 })
  // A build without Sepolia: its pages say so themselves.
  if (!isNetworkModeDeployed("ethereum-sepolia")) return NextResponse.json({ known: true })
  try {
    const lookup = await withNetworkMode("ethereum-sepolia", () => lookUpMarketAddress(kind as MarketAddressKind, "sepolia", path))
    return NextResponse.json({ known: lookup.found }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 })
  }
}
