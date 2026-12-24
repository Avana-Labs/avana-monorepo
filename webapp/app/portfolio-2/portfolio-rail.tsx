"use client"

import { memo } from "react"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"

/**
 * The rail's desktop placement (P30): one column that always sits 40px under the 48px header (88px) while the page
 * scrolls down and back up, so it can never be left anywhere else. It is never taller than the screen between there and
 * the 48px footer clearance (the 32px footer and 16px above it); a taller rail scrolls inside itself, so Activity's
 * rows and pager are reached by scrolling over the rail. A rail that fits has nothing to scroll, and the app draws no
 * scrollbar anywhere (globals.css). Below `lg` the rail stacks under the main column and nothing sticks or scrolls.
 */
export const RAIL_STICKY_CLASS = "lg:sticky lg:top-[88px] lg:z-10 lg:max-h-[calc(100vh-136px)] lg:overflow-y-auto"

/** The right rail: For you (the hot markets), then Recent activities, both at full height. `className` places the rail in the page's grid. */
export const PortfolioRail = memo(function PortfolioRail({ className }: { className?: string }) {
  return (
    // Below lg the rail stacks in the page column: its rows' 12px inset moves out into the gutter, so the titles and rows
    // line up with Tokens, Pools and Learn above and below it (MB4). From lg it is its own column again.
    <aside className={cn("-mx-3 min-w-0 lg:mx-0", className)}>
      {/* From lg the first title's words start level with "Net value": their 40px row holds them a little lower. */}
      <div className={cn("space-y-5 lg:-mt-2.5", RAIL_STICKY_CLASS)} data-testid="portfolio2-rail">
        <HotMarketsCard panel />
        <ActivityRail />
      </div>
    </aside>
  )
})
