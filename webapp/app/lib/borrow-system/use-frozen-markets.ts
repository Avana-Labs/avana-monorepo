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
  return useFrozenBands().slugs
}

/** The frozen bands, and whether their flags have loaded (always, without a Convex client: nothing to wait for). */
function useFrozenBands(): { slugs: ReadonlySet<string>; loaded: boolean } {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return LOADED_NONE
  return useListedFrozenBands()
}

const LOADED_NONE = { slugs: NONE, loaded: true } as const

function useListedFrozenBands(): { slugs: ReadonlySet<string>; loaded: boolean } {
  const docs = useFastQuery(api.collateralMarkets.listLite, {}) as unknown as CollateralMarketDoc[] | undefined
  return useMemo(() => (docs ? { slugs: frozenBandSlugs(docs), loaded: true } : { slugs: NONE, loaded: false }), [docs])
}

/**
 * The main button's reason when a frozen market refuses this action (`MARKET_FROZEN`), else null; `pending` while the
 * flags are still loading, so the button holds instead of letting the action through a frozen market (R2#21).
 * `marketId` is a Borrow pool slug or a Loop market id.
 */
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

/** `useFrozenMarket`'s reason alone. */
export function useFrozenMarketReason(product: string, kind: string, marketId: string | null | undefined): string | null {
  return useFrozenMarket(product, kind, marketId).reason
}
