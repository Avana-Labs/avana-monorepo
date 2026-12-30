"use client"

import { memo } from "react"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"

export const PortfolioRail = memo(function PortfolioRail({ className }: { className?: string }) {
  return (
    <aside className={cn("-mx-3 min-w-0 lg:mx-0", className)}>
      {/* From lg the first title's words start level with "Available Balance": their 40px row holds them a little lower. */}
      <div className="space-y-5 lg:-mt-2.5" data-testid="portfolio2-rail">
        <HotMarketsCard panel />
        <ActivityRail />
      </div>
    </aside>
  )
})
