import "server-only"
import { preloadedQueryResult } from "convex/nextjs"
import type { QuickStatsPreload } from "@/app/lib/detail-page/quick-stats-preload"
import type { DeltaStat } from "@/app/lib/borrow-detail/types"

export type PreloadedQuickStatRow = {
  id: string
  value: string
  delta?: DeltaStat
}

export function readPreloadedQuickStats(
  preload: QuickStatsPreload | null,
): ReadonlyArray<PreloadedQuickStatRow> | null {
  if (!preload) return null
  try {
    const rows = preloadedQueryResult(preload)
    return rows && rows.length > 0 ? (rows as ReadonlyArray<PreloadedQuickStatRow>) : null
  } catch {
    return null
  }
}
