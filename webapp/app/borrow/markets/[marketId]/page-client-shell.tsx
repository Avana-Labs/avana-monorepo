"use client"

import type { PoolDetail } from "@/app/lib/borrow-detail"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { PoolDetailClient } from "@/app/borrow/pool/[poolId]/pool-detail-client"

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
  return <PoolDetailClient detail={detail} bands={bands} bandSlugs={bandSlugs} />
}
