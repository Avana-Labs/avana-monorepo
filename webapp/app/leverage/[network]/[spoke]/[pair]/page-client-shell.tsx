"use client"

import { useMemo } from "react"
import { localizeChartFeed, localizeHeroFeeds } from "@/app/lib/chart-feeds"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketDetailClient } from "./market-detail-client"

/** Every chart on the page reads in the page's language, the debt side's included. */
function localizeLoopFeeds(detail: LoopMarketDetail): LoopMarketDetail {
  const localized = localizeHeroFeeds(detail)
  return {
    ...localized,
    ...(detail.heroDrawCapFeed ? { heroDrawCapFeed: localizeChartFeed(detail.heroDrawCapFeed) } : {}),
    ...(detail.heroSpokeUtilizationFeed ? { heroSpokeUtilizationFeed: localizeChartFeed(detail.heroSpokeUtilizationFeed) } : {}),
  }
}

export function LoopMarketDetailClientShell({ detail: serverDetail }: { detail: LoopMarketDetail }) {
  const detail = useMemo(() => localizeLoopFeeds(serverDetail), [serverDetail])
  return <MarketDetailClient detail={detail} />
}
