"use client"

import { useMemo } from "react"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { expandHeroFeeds, type WireHeroFeeds } from "@/app/lib/chart-feeds/compact"
import { PoolDetailClient } from "./pool-detail-client"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"

/**
 * A signed-out visitor's Borrow and Lend pages sit under the public price tree, which mounts no Convex provider
 * (product-runtime-providers.tsx), while the detail page reads Convex directly (the chain clock, the position chart).
 * This provides one for them; with a provider above (signed in) it adds nothing.
 *
 * The hero chart's history arrives compact (`heroFeeds`) and is built back into the detail here, once per page data,
 * so every section below reads `detail.heroFeed` and its two siblings as before.
 */
export function BorrowMarketDetailClientShell({
  detail,
  heroFeeds,
  bands,
  bandSlugs,
}: {
  detail: PoolDetail
  heroFeeds?: WireHeroFeeds
  bands?: readonly CollateralBand[]
  /** The pool's band market slugs, canonical first. */
  bandSlugs?: readonly string[]
}) {
  const detailWithFeeds = useMemo(
    () => (heroFeeds ? { ...detail, ...expandHeroFeeds(heroFeeds) } : detail),
    [detail, heroFeeds],
  )
  return (
    <SiweConvexProvider>
      <PoolDetailClient detail={detailWithFeeds} bands={bands} bandSlugs={bandSlugs} />
    </SiweConvexProvider>
  )
}
