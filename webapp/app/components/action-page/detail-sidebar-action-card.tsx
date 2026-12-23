"use client"

import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { KeepTokenPillContext } from "@/app/components/action-page/action-session-loading"

/**
 * A detail page's sidebar card, in the page and in its loading shell. Its loaded card always shows the token pill, so
 * a loading card in it keeps the pill's box (KeepTokenPillContext) and the card never changes height (T3).
 */
export function DetailSidebarActionCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <KeepTokenPillContext.Provider value>
      <div className={cn("flex flex-col gap-1", className)} data-testid="detail-sidebar-action-card" data-wave-surface="">
        {children}
      </div>
    </KeepTokenPillContext.Provider>
  )
}
