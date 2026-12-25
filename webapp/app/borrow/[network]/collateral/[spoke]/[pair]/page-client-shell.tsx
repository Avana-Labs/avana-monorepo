"use client"

import { useMemo } from "react"
import { localizeHeroFeeds } from "@/app/lib/chart-feeds"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { expandHeroFeeds, type WireHeroFeeds } from "@/app/lib/chart-feeds/compact"
import { PoolDetailClient } from "./pool-detail-client"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"

/** A signed-out visitor's Borrow and Lend pages sit under the public price tree, which mounts no Convex provider (product-runtime-providers.tsx), while the detail page reads Convex directly (the chain clock, the position chart). */
export function BorrowMarketDetailClientShell({
  detail: serverDetail,
  heroFeeds,
  bands,
  bandSlugs,
  pageSlug,
}: {
  detail: PoolDetail
  heroFeeds?: WireHeroFeeds
  bands?: readonly CollateralBand[]
  bandSlugs?: readonly string[]
  pageSlug?: string
}) {
  const detail = useMemo(
    () => localizeHeroFeeds(heroFeeds ? { ...serverDetail, ...expandHeroFeeds(heroFeeds) } : serverDetail),
    [serverDetail, heroFeeds],
  )
  return (
    <SiweConvexProvider>
      <PoolDetailClient detail={detail} bands={bands} bandSlugs={bandSlugs} pageSlug={pageSlug} />
    </SiweConvexProvider>
  )
}
