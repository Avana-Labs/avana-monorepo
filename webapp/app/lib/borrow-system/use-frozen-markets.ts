"use client"

import { useMemo } from "react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { MARKET_FROZEN, bandSlugOf, frozenBandSlugs, frozenRefuses } from "./frozen-bands"

const NONE: ReadonlySet<string> = new Set()

function useFrozenBands(): { slugs: ReadonlySet<string>; loaded: boolean } {
  if (!hasConvexClient) return LOADED_NONE
  return useListedFrozenBands()
}

const LOADED_NONE = { slugs: NONE, loaded: true } as const

function useListedFrozenBands(): { slugs: ReadonlySet<string>; loaded: boolean } {
  const docs = useFastQuery(api.collateralMarkets.listLite, {}) as unknown as CollateralMarketDoc[] | undefined
  return useMemo(() => (docs ? { slugs: frozenBandSlugs(docs), loaded: true } : { slugs: NONE, loaded: false }), [docs])
}

/** The main button's reason when a frozen market refuses this action (`MARKET_FROZEN`), else null; `pending` while the flags are still loading, so the button holds instead of letting the action through a frozen market. */
export function useFrozenMarket(
  product: string,
  kind: string,
  marketId: string | null | undefined,
): { reason: string | null; pending: boolean } {
  const { slugs, loaded } = useFrozenBands()
  const applies = Boolean(marketId) && frozenRefuses(product, kind)
  return {
    reason: applies && slugs.has(bandSlugOf(marketId!)) ? MARKET_FROZEN : null,
    pending: applies && !loaded,
  }
}
