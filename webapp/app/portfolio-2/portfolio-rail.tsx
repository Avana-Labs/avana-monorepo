"use client"

import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"
import { useStickyRail } from "./use-sticky-rail"

/**
 * The rail's desktop placement (P30): one column at its full height, nothing scrolling inside it, that sticks like X's
 * sidebar. A rail that fits the screen stays 40px under the 48px header, as v4's; a taller one scrolls with the page
 * until its bottom shows 16px above the 32px footer and sticks there, and on a scroll back up moves down with the page
 * until its top is 88px down, then sticks there. The insets come from useStickyRail; until it measures (and on the
 * server) the rail sticks 88px from the top. Below `lg` the rail stacks under the main column and nothing sticks.
 */
export const RAIL_STICKY_CLASS =
  "lg:sticky lg:top-[var(--rail-top,88px)] lg:bottom-[var(--rail-bottom,auto)] lg:z-10 lg:shrink-0"

/** Above the rail: its place in the column (useStickyRail), 0 until the scroll turns. Desktop only. */
export const RAIL_SPACER_CLASS = "lg:h-[var(--rail-offset,0px)] lg:shrink-0"

/** Under the rail: gives the spacer's height back, so the column (and the page) never grows with it. */
export const RAIL_TRAILER_CLASS = "lg:mt-[calc(var(--rail-offset,0px)*-1)] lg:shrink-0"

/** The right rail: Hot markets, then Activity, both at full height. `className` places the rail in the page's grid. */
export function PortfolioRail({ className }: { className?: string }) {
  const ref = useStickyRail<HTMLDivElement>()
  return (
    // A flex column from lg, so the trailer's negative margin never collapses into the rail's.
    <aside className={cn("min-w-0 lg:flex lg:flex-col", className)}>
      <div aria-hidden className={RAIL_SPACER_CLASS} data-testid="portfolio2-rail-spacer" />
      <div ref={ref} className={cn("space-y-5", RAIL_STICKY_CLASS)} data-testid="portfolio2-rail">
        {/* P31: the large rows (Activity's are its own), so the rail keeps its weight beside the compact chart. */}
        <HotMarketsCard rowSize="large" />
        <ActivityRail />
      </div>
      <div aria-hidden className={RAIL_TRAILER_CLASS} />
    </aside>
  )
}
