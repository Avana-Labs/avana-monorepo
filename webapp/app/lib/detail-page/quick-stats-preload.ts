import "server-only"
import type { Preloaded } from "convex/react"
import { getFunctionName } from "convex/server"
import { convexToJson, type Value } from "convex/values"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { isSandboxRequest } from "@/app/lib/network-mode/server"

type QuickStatsScope = "asset" | "pool" | "lend"
export type QuickStatsPreload = Preloaded<typeof api.markets.getQuickStats>

export async function preloadDetailQuickStats(scope: QuickStatsScope, slug: string): Promise<QuickStatsPreload | null> {
  if (await isSandboxRequest()) return sandboxQuickStats(scope, slug)
  try {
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
  return {
    _name: "markets:getQuickStats",
    _argsJSON: JSON.stringify(args),
    _valueJSON: JSON.stringify(value),
  } as unknown as QuickStatsPreload
}
