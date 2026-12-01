"use client"

import type { PoolDetail } from "@/app/lib/borrow-detail"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import { PoolDetailClient } from "@/app/borrow/pool/[poolId]/pool-detail-client"

export function BorrowMarketDetailClientShell({
  detail,
  bands,
}: {
  detail: PoolDetail
  bands?: readonly CollateralBand[]
}) {
  return <PoolDetailClient detail={detail} bands={bands} />
}
