"use client"

/** Public market-reference hydrate only (no wallet / swap / rewards queries). */
import { useContext, useEffect, useMemo } from "react"
import { api } from "@/convex/_generated/api"
import type { ConvexMarketSnapshot } from "@/app/lib/borrow-system/market-hydration"
import type { LendConvexSnapshot } from "@/app/lib/lend-system/market-hydration"
import { PriceStatusContext, usePriceFor } from "@/app/lib/prices/token-prices-context"
import { useBorrowSessionContext, useLendSessionContext } from "./avana-sessions-provider"
import type { ProductRuntimeScope } from "./product-runtime-scope"
import { withMarketVisuals } from "@/app/lib/markets/with-visuals"
import { useMarketVisuals } from "@/app/lib/markets/use-market-visuals"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

export function ConvexMarketSnapshotHydrators({ scope }: { scope: ProductRuntimeScope }) {
  const borrow = useBorrowSessionContext()
  const lend = useLendSessionContext()
  const priceFor = usePriceFor()
  const priceStatus = useContext(PriceStatusContext)
  const rawSnapshots = useFastQuery(api.markets.listMarketSnapshots, scope.marketSnapshots ? {} : "skip", { persist: true })
  const visuals = useMarketVisuals(scope.marketSnapshots)
  const snapshots = useMemo(() => (rawSnapshots ? withMarketVisuals(rawSnapshots, visuals) : undefined), [rawSnapshots, visuals])

  useEffect(() => {
    if (!scope.hydrateBorrowMarkets || !snapshots) return
    const rows = snapshots
      .filter((row) => row.scope === "pool" || row.scope === "asset")
      .map((row) => {
        if (row.scope !== "asset" || row.assetPriceUsd !== undefined) return row
        const assetPriceUsd = priceFor(row.symbol)
        return assetPriceUsd != null ? { ...row, assetPriceUsd } : row
      })
    if (rows.length > 0) borrow.hydrateMarketData(rows as ConvexMarketSnapshot[])
  }, [borrow.hydrateMarketData, priceFor, scope.hydrateBorrowMarkets, snapshots])

  useEffect(() => {
    if (!scope.hydrateLendMarkets || !snapshots) return
    const rows = snapshots
      .filter((row) => row.scope === "lend")
      .map((row) => {
        if (row.assetPriceUsd !== undefined) return row
        const assetPriceUsd = priceFor(row.symbol)
        return assetPriceUsd != null
          ? { ...row, assetPriceUsd, priceUpdatedAt: priceStatus?.updatedAt ?? undefined }
          : row
      })
    if (rows.length > 0) lend.hydrateMarketData(rows as LendConvexSnapshot[])
  }, [lend.hydrateMarketData, priceFor, priceStatus?.updatedAt, scope.hydrateLendMarkets, snapshots])

  return null
}
