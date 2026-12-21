"use client"

import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"

const NO_BANDS: readonly CollateralMarketDoc[] = []

/** The listed band markets (`collateralMarkets.list`), read only while the wallet holds an LP to describe. */
export function useBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_BANDS
  return useListedBandMarkets(needed)
}

function useListedBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  const docs = useFastQuery(api.collateralMarkets.listLite, needed ? {} : "skip")
  return (docs as unknown as CollateralMarketDoc[] | undefined) ?? NO_BANDS
}
