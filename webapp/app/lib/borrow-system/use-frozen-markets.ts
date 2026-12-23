"use client"

import { useMemo } from "react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { MARKET_FROZEN, bandSlugOf, frozenBandSlugs, frozenRefuses } from "./frozen-bands"

const NONE: ReadonlySet<string> = new Set()

/** The listed band markets that are frozen (`collateralMarkets.listLite`, which carries each band's flag). */
export function useFrozenBandSlugs(): ReadonlySet<string> {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NONE
  return useListedFrozenBands()
}

function useListedFrozenBands(): ReadonlySet<string> {
  const docs = useFastQuery(api.collateralMarkets.listLite, {}) as unknown as CollateralMarketDoc[] | undefined
  return useMemo(() => (docs ? frozenBandSlugs(docs) : NONE), [docs])
}

/**
 * The main button's reason when a frozen market refuses this action (`MARKET_FROZEN`), else null. `marketId` is a
 * Borrow pool slug or a Loop market id.
 */
export function useFrozenMarketReason(product: string, kind: string, marketId: string | null | undefined): string | null {
  const frozen = useFrozenBandSlugs()
  return marketId && frozenRefuses(product, kind) && frozen.has(bandSlugOf(marketId)) ? MARKET_FROZEN : null
}
