import "server-only"
import { preloadQuery } from "convex/nextjs"
import type { Preloaded } from "convex/react"
import { api } from "@/convex/_generated/api"
import { isSandboxRequest } from "@/app/lib/network-mode/server"

/**
 * Server-side `getQuickStats` preload. The page reads it with `readPreloadedQuickStats` and
 * merges it into `detail` on the server; the token is not passed to client components (it
 * would re-serialize the result into the RSC payload). `null` with no deployment URL (CI/Lighthouse),
 * so the grid falls back to the server-built static stats. In Sandbox the Sandbox snapshot answers,
 * in the same preloaded shape.
 */
type QuickStatsScope = "asset" | "pool" | "lend"
export type QuickStatsPreload = Preloaded<typeof api.markets.getQuickStats>

export async function preloadDetailQuickStats(scope: QuickStatsScope, slug: string): Promise<QuickStatsPreload | null> {
  if (await isSandboxRequest()) return sandboxQuickStats(scope, slug)
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!url || !/^https?:\/\//.test(url)) return null
  try {
    return await preloadQuery(api.markets.getQuickStats, { scope, slug })
  } catch {
    return null
  }
}

async function sandboxQuickStats(scope: QuickStatsScope, slug: string): Promise<QuickStatsPreload | null> {
  const { sandboxServerQuery } = await import("@/app/lib/sandbox-mode/server-reads")
  const args = { scope, slug }
  const value = await sandboxServerQuery("markets:getQuickStats", args).catch(() => null)
  if (value == null) return null
  // The snapshot holds plain JSON, so it serializes as Convex's own preload does.
  return {
    _name: "markets:getQuickStats",
    _argsJSON: JSON.stringify(args),
    _valueJSON: JSON.stringify(value),
  } as unknown as QuickStatsPreload
}
