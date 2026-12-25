"use client"

import { api } from "@/convex/_generated/api"
import type { HolderScope, TopHolders } from "@/convex/holders"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

export type { HolderScope, TopHolders } from "@/convex/holders"

export function useTopHolders(args: { chainId: number | undefined; scope: HolderScope; slug: string | undefined; limit?: number; offset?: number }): TopHolders | null | undefined {
  const { chainId, scope, slug, limit, offset } = args
  return useFastQuery(api.holders.top, chainId !== undefined && slug ? { chainId, scope, slug, ...(limit === undefined ? {} : { limit }), ...(offset === undefined ? {} : { offset }) } : "skip")
}
