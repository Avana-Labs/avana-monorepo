"use client"

import { memo } from "react"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"

export const PortfolioRail = memo(function PortfolioRail({ className }: { className?: string }) {
  return (
    <aside className={cn("-mx-3 min-w-0 lg:mx-0", className)}>
      {/* From lg the first title's words start level with the tab's first heading: their 40px row holds them a little lower. */}
      <div className="space-y-5 lg:-mt-2.5 lg:space-y-4" data-testid="portfolio2-rail">
        <HotMarketsCard panel />
        {/* From lg a hairline parts the two flat lists. */}
        <div aria-hidden className="mx-3 hidden h-px bg-border lg:block" />
        <ActivityRail />
      </div>
    </aside>
  )
})
