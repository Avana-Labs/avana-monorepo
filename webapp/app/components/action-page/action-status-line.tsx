import type { ReactNode } from "react"

/**
 * The one status line of an action card, right above its main button (empty-states spec, Josue 2 Dec 2026). It says,
 * in one sentence, why the button can't do the action. Kept in its own module so loading and error panels can use it
 * without pulling in the configure stage.
 */
export function ActionStatusLine({ children }: { children: ReactNode }) {
  return (
    <p className="px-1 text-[13px] leading-snug text-muted-foreground" data-testid="action-status-line">
      {children}
    </p>
  )
}
