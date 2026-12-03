import type { ReactNode } from "react"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import { cn } from "@/lib/utils"

/**
 * The one status line of an action card, right above its main button (empty-states spec, Josue 2 Dec 2026). It says,
 * in one sentence, why the button can't do the action. Kept in its own module so loading and error panels can use it
 * without pulling in the configure stage.
 */
export function ActionStatusLine({ children }: { children: ReactNode }) {
  return (
    // Inset as a card's text, so it lines up with the cards above it (L9).
    <p className={cn(ACTION_INSET_CLASS, "text-[13px] leading-snug text-muted-foreground")} data-testid="action-status-line">
      {children}
    </p>
  )
}
