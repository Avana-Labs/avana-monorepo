"use client"

import type { LoopPageData } from "@/app/lib/loop-system/types"
import { LoopHero } from "./components/loop-hero"
import { ExploreLoopsMarketsTable } from "./components/explore-loops-markets-table"

export function LoopClient({ pageData }: { pageData: LoopPageData }) {
  // Render the server-provided page data as-is: it already carries the live Convex markets, so the first paint is
  // real and nothing swaps underneath the reader. Wallet positions are shown on the detail and action pages.
  return (
    <main className="container mx-auto px-4 py-8">
      <h1 className="sr-only">Loop markets</h1>
      <div className="mx-auto max-w-[1152px]">
        <LoopHero metrics={pageData.heroMetrics} />
        <ExploreLoopsMarketsTable
          rows={pageData.rows}
          trendingSnapshots={pageData.trendingSnapshots}
          pageSize={pageData.pageSize}
        />
      </div>
    </main>
  )
}
