"use client"

import { api } from "@/convex/_generated/api"
import type { OracleConfig, OracleScope } from "@/convex/oracle"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

export type { AssetOracleConfig, GovernedBy, LpOracleConfig, OracleConfig, OracleScope, OracleSourceView } from "@/convex/oracle"

/** A detail page's oracle (`oracle.config`). `undefined` while loading or skipped, `null` when not read yet or no page. */
export function useOracleConfig(args: { chainId: number | undefined; scope: OracleScope; slug: string | undefined }): OracleConfig | null | undefined {
  const { chainId, scope, slug } = args
  return useFastQuery(api.oracle.config, chainId !== undefined && slug ? { chainId, scope, slug } : "skip")
}
