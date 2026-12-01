"use client"

import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { HistoryRange, OracleConfig, OraclePricePoint, OracleScope } from "@/convex/oracle"

export type { AssetOracleConfig, GovernedBy, HistoryRange, LpOracleConfig, OracleConfig, OraclePricePoint, OracleScope, OracleSourceView } from "@/convex/oracle"

/** A detail page's oracle (`oracle.config`). `undefined` while loading or skipped, `null` when not read yet or no page. */
export function useOracleConfig(args: { chainId: number | undefined; scope: OracleScope; slug: string | undefined }): OracleConfig | null | undefined {
  const { chainId, scope, slug } = args
  return useQuery(api.oracle.config, chainId !== undefined && slug ? { chainId, scope, slug } : "skip")
}

/** The recorded oracle price of a detail page over `range` (`oracle.history`), oldest first; `undefined` while loading. */
export function useOracleHistory(args: { chainId: number | undefined; scope: OracleScope; slug: string | undefined; range: HistoryRange }): OraclePricePoint[] | undefined {
  const { chainId, scope, slug, range } = args
  return useQuery(api.oracle.history, chainId !== undefined && slug ? { chainId, scope, slug, range } : "skip")
}
