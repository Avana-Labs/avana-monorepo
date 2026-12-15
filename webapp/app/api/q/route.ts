import { ConvexHttpClient } from "convex/browser"
import { NextResponse } from "next/server"
import { EDGE_FRESH_SECONDS, EDGE_QUERIES, EDGE_STALE_SECONDS } from "@/app/lib/convex/edge-queries"

/**
 * One public Convex read, cached at Vercel's edge (edge-queries.ts lists what may be read). The live deployment only:
 * Sandbox pages answer their reads in the tab and never call this.
 */
export const runtime = "edge"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const name = url.searchParams.get("f") ?? ""
  if (!EDGE_QUERIES.has(name)) return NextResponse.json({ error: "unknown query" }, { status: 404 })
  let args: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(url.searchParams.get("a") || "{}")
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("args")
    args = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: "bad args" }, { status: 400 })
  }
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!convexUrl || !/^https?:\/\//.test(convexUrl)) return NextResponse.json({ error: "no deployment" }, { status: 503 })
  try {
    // The name is checked against the list above; the client takes a function path string.
    const value: unknown = await new ConvexHttpClient(convexUrl).query(name as never, args as never)
    const cache = `public, s-maxage=${EDGE_FRESH_SECONDS}, stale-while-revalidate=${EDGE_STALE_SECONDS}`
    return NextResponse.json(
      { value: value ?? null },
      { headers: { "Cache-Control": "public, max-age=0, must-revalidate", "CDN-Cache-Control": cache, "Vercel-CDN-Cache-Control": cache } },
    )
  } catch {
    return NextResponse.json({ error: "read failed" }, { status: 502, headers: { "Cache-Control": "no-store" } })
  }
}
