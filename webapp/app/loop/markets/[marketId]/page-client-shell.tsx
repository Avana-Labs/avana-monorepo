"use client"

import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketDetailClient } from "./market-detail-client"

export function LoopMarketDetailClientShell({ detail }: { detail: LoopMarketDetail }) {
  return <MarketDetailClient detail={detail} />
}
