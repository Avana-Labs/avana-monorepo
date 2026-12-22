import "server-only"
import type { Preloaded } from "convex/react"
import { getFunctionName } from "convex/server"
import { convexToJson, type Value } from "convex/values"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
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
  try {
    // Through the shared reader (server-client.ts), not `preloadQuery`: one Convex call a minute per market, not one
    // per view. The shape is the one `preloadQuery` returns; a Convex answer is always a Convex value.
    const args = { scope, slug }
    const value = await publicConvexClient()?.query(api.markets.getQuickStats, args)
    if (value == null) return null
    return { _name: getFunctionName(api.markets.getQuickStats), _argsJSON: convexToJson(args), _valueJSON: convexToJson(value as unknown as Value) } as unknown as QuickStatsPreload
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
