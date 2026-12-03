"use client"

import type { PoolDetail } from "@/app/lib/borrow-detail"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { PoolDetailClient } from "@/app/borrow/pool/[poolId]/pool-detail-client"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"

/**
 * A signed-out visitor's Borrow and Lend pages sit under the public price tree, which mounts no Convex provider
 * (product-runtime-providers.tsx), while the detail page reads Convex directly (the chain clock, the position chart).
 * This provides one for them; with a provider above (signed in) it adds nothing.
 */
export function BorrowMarketDetailClientShell({
  detail,
  bands,
  bandSlugs,
}: {
  detail: PoolDetail
  bands?: readonly CollateralBand[]
  /** The pool's band market slugs, canonical first. */
  bandSlugs?: readonly string[]
}) {
  return (
    <SiweConvexProvider>
      <PoolDetailClient detail={detail} bands={bands} bandSlugs={bandSlugs} />
    </SiweConvexProvider>
  )
}
