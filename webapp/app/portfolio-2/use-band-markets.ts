"use client"

import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"

const NO_BANDS: readonly CollateralMarketDoc[] = []

export function useBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  if (!hasConvexClient) return NO_BANDS
  return useListedBandMarkets(needed)
}

function useListedBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  const docs = useFastQuery(api.collateralMarkets.listLite, needed ? {} : "skip")
  return (docs as unknown as CollateralMarketDoc[] | undefined) ?? NO_BANDS
}
