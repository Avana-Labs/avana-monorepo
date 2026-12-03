"use client"

import type { LoopPageData } from "@/app/lib/loop-system/types"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { LoopHero } from "./components/loop-hero"
import { ExploreLoopsMarketsTable } from "./components/explore-loops-markets-table"
import { LoopFeatured } from "./components/loop-featured"

export function LoopClient({ pageData }: { pageData: LoopPageData }) {
  // Render the server-provided page data as-is: it already carries the live Convex markets, so the first paint is
  // real and nothing swaps underneath the reader. Wallet positions are shown on the detail and action pages.
  return (
    <main className="container mx-auto px-4 pb-8 pt-6 md:pt-10">
      <h1 className="sr-only">Loop markets</h1>
      <div className="mx-auto max-w-[1120px]">
        <LoopHero metrics={pageData.heroMetrics} />
        <LoopFeatured markets={pageData.featured} />
        {/* The top markets by APY across every product (Loop, Borrow pools, Umbrella, Lend). */}
        <HotMarketsCard layout="grid" className="mt-7" />
        <ExploreLoopsMarketsTable
          rows={pageData.rows}
          pageSize={pageData.pageSize}
          showHowItWorks={pageData.featured.length === 0}
        />
      </div>
    </main>
  )
}
