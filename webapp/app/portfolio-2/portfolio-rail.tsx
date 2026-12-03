"use client"

import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"
import { PortfolioSwitchLink } from "./portfolio-switch-link"

/**
 * The rail's desktop placement, as v4's (P1b): it stays 40px under the 48px header while the page scrolls, and is
 * never taller than the screen between there and 16px above the 32px footer. Below `lg` the rail stacks under the
 * main column and nothing sticks.
 */
export const RAIL_STICKY_CLASS = "lg:sticky lg:top-[88px] lg:z-10 lg:flex lg:max-h-[calc(100dvh-136px)] lg:flex-col"

/**
 * The right rail: Hot markets at its own height, then Activity, whose rows scroll inside its card over its pinned
 * pager, so the pager is always on screen. The switch link sits under the rail, where it overlaps nothing.
 */
export function PortfolioRail() {
  return (
    <aside className="min-w-0">
      <div className={cn("space-y-5", RAIL_STICKY_CLASS)} data-testid="portfolio2-rail">
        <div className="lg:shrink-0">
          <HotMarketsCard />
        </div>
        <ActivityRail className="lg:min-h-0 lg:flex-1" />
      </div>
      <div className="mt-5 flex justify-end">
        <PortfolioSwitchLink to="current" />
      </div>
    </aside>
  )
}
