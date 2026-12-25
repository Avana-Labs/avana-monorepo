"use client"

import { useMemo } from "react"
import { localizeHeroFeeds } from "@/app/lib/chart-feeds"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketDetailClient } from "./market-detail-client"

export function LoopMarketDetailClientShell({ detail: serverDetail }: { detail: LoopMarketDetail }) {
  const detail = useMemo(() => localizeHeroFeeds(serverDetail), [serverDetail])
  return <MarketDetailClient detail={detail} />
}
