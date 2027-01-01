import { NextResponse } from "next/server"
import { assertSameOriginRead } from "../_lib/request-guards"
import { getLendMarketDetailFromConvex } from "@/app/lib/lend-detail/convex-detail"
import { SANDBOX_MARKET_ADDRESSES } from "@/app/lib/market-address/sandbox-addresses"
import { SEPOLIA_MARKET_ADDRESSES } from "@/app/lib/market-address/sepolia-addresses"
import { isNetworkModeDeployed, parseNetworkMode } from "@/app/lib/network-mode/modes"
import { withNetworkMode } from "@/app/lib/network-mode/server"

const CDN_CACHE = "public, s-maxage=300, stale-while-revalidate=900"
const SHARED_CACHE = { "Cache-Control": "public, max-age=60", "CDN-Cache-Control": CDN_CACHE, "Vercel-CDN-Cache-Control": CDN_CACHE }
const RANGE_DAYS = { "1D": 1, "7D": 7, "30D": 30, "90D": 90, "1Y": 365 } as const
const MAX_POINTS = 200
const DAY_MS = 86_400_000

const timeOf = (t: string) => Date.parse(t.includes("T") ? t : `${t}T00:00:00Z`)

function downsample<T>(points: readonly T[]): T[] {
  if (points.length <= MAX_POINTS) return [...points]
  return Array.from({ length: MAX_POINTS }, (_, i) => points[Math.round((i * (points.length - 1)) / (MAX_POINTS - 1))]!)
}

/**
 * An Earn market's utilization line over a range, the points its Earn page's Utilization chart draws, for Ask AI to
 * chart ("Chart USDC utilization over 30 days"). Same-origin reads only; one copy a market and range at the edge.
 */
export async function GET(request: Request) {
  if (!assertSameOriginRead(request)) return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  const params = new URL(request.url).searchParams
  const mode = parseNetworkMode(params.get("network"))
  const token = (params.get("token") ?? "").toLowerCase()
  const range = params.get("range") ?? ""
  if (!mode || !isNetworkModeDeployed(mode) || !/^[a-z0-9.]{1,16}$/.test(token) || !(range in RANGE_DAYS))
    return NextResponse.json({ error: "bad request" }, { status: 400 })
  const entries = mode === "sandbox" ? SANDBOX_MARKET_ADDRESSES : mode === "ethereum-sepolia" ? SEPOLIA_MARKET_ADDRESSES : []
  const market = entries.find((entry) => entry.kind === "earn" && entry.path.endsWith(`/${token}`))
  if (!market) return NextResponse.json({ error: "no market" }, { status: 404 })
  try {
    const detail = await withNetworkMode(mode, () => getLendMarketDetailFromConvex(market.id))
    const line = (detail?.supplyBorrow.utilization.points ?? [])
      .map((point) => ({ t: timeOf(point.t), v: point.v }))
      .filter((point) => Number.isFinite(point.t) && Number.isFinite(point.v))
      .sort((a, b) => a.t - b.t)
    const end = line.at(-1)?.t ?? 0
    const shown = line.filter((point) => point.t >= end - RANGE_DAYS[range as keyof typeof RANGE_DAYS] * DAY_MS)
    if (!detail || shown.length < 2) return NextResponse.json({ error: "no history" }, { status: 404, headers: { "Cache-Control": "no-store" } })
    return NextResponse.json(
      { symbol: detail.hero.symbol, points: downsample(shown).map((point) => ({ t: point.t, v: Math.min(100, Math.max(0, point.v)) })) },
      { headers: SHARED_CACHE },
    )
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }
}
