import { ConvexHttpClient } from "convex/browser"
import { NextResponse } from "next/server"
import { clientKey, rateLimit } from "../_lib/request-guards"
import { CONFIG_COPY, CONFIG_READS, EDGE_FRESH_SECONDS, EDGE_ONLY_READS, EDGE_QUERIES, EDGE_STALE_SECONDS, edgeSnapshotPath } from "@/app/lib/convex/edge-queries"

/** The configuration reads the explorers copy carries (services/convex edgeSnapshot.ts writes the same). */
async function configReads(client: ConvexHttpClient): Promise<Record<string, unknown>> {
  const names = [...CONFIG_READS]
  const answers = await Promise.all(names.map((name) => client.query(name as never, {} as never).catch(() => undefined) as Promise<unknown>))
  return Object.fromEntries(names.flatMap((name, index) => (answers[index] === undefined ? [] : [[edgeSnapshotPath(name, {}), answers[index]]])))
}

/**
 * What the listed reads take: a few short values, or one list of market slugs. Every distinct argument is a cache miss
 * and a Convex call, so anything longer or nested is refused before it costs one.
 */
const MAX_ARGS_CHARS = 4_000
const isPlain = (value: unknown) =>
  typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && value.length <= 128)
const allowedArgs = (args: Record<string, unknown>) =>
  Object.keys(args).length <= 6 && Object.values(args).every((v) => isPlain(v) || (Array.isArray(v) && v.length <= 200 && v.every(isPlain)))
/** Reads one visitor may cause a minute on one instance (a CDN copy does not reach this route): a page causes a dozen, and an office shares one address. */
const MISSES_PER_MINUTE = 1_200

/**
 * One public Convex read, cached at Vercel's edge (edge-queries.ts lists what may be read). The live deployment only:
 * Sandbox pages answer their reads in the tab and never call this.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const name = url.searchParams.get("f") ?? ""
  if (!EDGE_QUERIES.has(name) && !EDGE_ONLY_READS.has(name)) return NextResponse.json({ error: "unknown query" }, { status: 404 })
  if (!rateLimit(`edge-read:${clientKey(request)}`, MISSES_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "too many reads" }, { status: 429, headers: { "Cache-Control": "no-store" } })
  }
  let args: Record<string, unknown>
  try {
    const text = url.searchParams.get("a") || "{}"
    if (text.length > MAX_ARGS_CHARS) throw new Error("args")
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("args")
    args = parsed as Record<string, unknown>
    if (!allowedArgs(args)) throw new Error("args")
  } catch {
    return NextResponse.json({ error: "bad args" }, { status: 400 })
  }
  // A wallet's own place on a board is its own read (use-once-query.ts): one copy per wallet would be no shared copy.
  if (EDGE_ONLY_READS.has(name) && "wallet" in args) return NextResponse.json({ error: "personal read" }, { status: 400 })
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!convexUrl || !/^https?:\/\//.test(convexUrl)) return NextResponse.json({ error: "no deployment" }, { status: 503 })
  try {
    // The name is checked against the list above; the client takes a function path string.
    const client = new ConvexHttpClient(convexUrl)
    const value: unknown = await client.query(name as never, args as never)
    const also = name === CONFIG_COPY ? await configReads(client) : undefined
    // A read the browser takes from here alone is kept as long as its data stands (EDGE_ONLY_READS).
    const fresh = EDGE_ONLY_READS.get(name) ?? EDGE_FRESH_SECONDS
    const cache = `public, s-maxage=${fresh}, stale-while-revalidate=${Math.max(EDGE_STALE_SECONDS, fresh)}`
    return NextResponse.json(
      { value: value ?? null, ...(also ? { also } : {}) },
      { headers: { "Cache-Control": "public, max-age=0, must-revalidate", "CDN-Cache-Control": cache, "Vercel-CDN-Cache-Control": cache } },
    )
  } catch {
    return NextResponse.json({ error: "read failed" }, { status: 502, headers: { "Cache-Control": "no-store" } })
  }
}
