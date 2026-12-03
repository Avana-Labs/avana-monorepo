"use client"

import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { cn } from "@/lib/utils"
import { ActivityRail } from "./activity-rail"
import { PortfolioSwitchLink } from "./portfolio-switch-link"

/**
 * The rail's desktop placement, as v4's (P1b): one column that stays 40px under the 48px header while the page
 * scrolls, never taller than the screen between there and 16px above the 32px footer, and scrolls inside itself as
 * one area, so both cards read at their full height and Activity's pager comes at the rail's end. The app draws no
 * scrollbar anywhere (globals.css), so none is added here. Below `lg` the rail stacks under the main column and
 * nothing sticks.
 */
export const RAIL_STICKY_CLASS =
  "lg:sticky lg:top-[88px] lg:z-10 lg:max-h-[calc(100dvh-136px)] lg:overflow-y-auto lg:overscroll-contain"

/**
 * The right rail: Hot markets, then Activity, both at full height; from lg the switch link sits under the sticky part
 * (below lg the page ends on it, after Learn). `className` places the rail in the page's grid.
 */
export function PortfolioRail({ className }: { className?: string }) {
  return (
    <aside className={cn("min-w-0", className)}>
      <div className={cn("space-y-5", RAIL_STICKY_CLASS)} data-testid="portfolio2-rail">
        <HotMarketsCard />
        <ActivityRail />
      </div>
      <div className="mt-5 hidden justify-end lg:flex">
        <PortfolioSwitchLink to="current" />
      </div>
    </aside>
  )
}
