"use client"

import { memo } from "react"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"

/**
 * The right rail: For you (the hot markets), then Recent activities, both at full height. It scrolls with the page like
 * the rest of it: nothing in it sticks or scrolls on its own, on any screen. `className` places the rail in the page's grid.
 */
export const PortfolioRail = memo(function PortfolioRail({ className }: { className?: string }) {
  return (
    // Below lg the rail stacks in the page column: its rows' 12px inset moves out into the gutter, so the titles and rows
    // line up with Tokens, Pools and Learn above and below it (MB4). From lg it is its own column again.
    <aside className={cn("-mx-3 min-w-0 lg:mx-0", className)}>
      {/* From lg the first title's words start level with "Net value": their 40px row holds them a little lower. */}
      <div className="space-y-5 lg:-mt-2.5" data-testid="portfolio2-rail">
        <HotMarketsCard panel />
        <ActivityRail />
      </div>
    </aside>
  )
})
