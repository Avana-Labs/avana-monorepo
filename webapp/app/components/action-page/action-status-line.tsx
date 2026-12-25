import type { ReactNode } from "react"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import { cn } from "@/lib/utils"

export function ActionStatusLine({ children }: { children: ReactNode }) {
  return (
    <p className={cn(ACTION_INSET_CLASS, "text-[13px] leading-snug text-muted-foreground")} data-testid="action-status-line">
      {children}
    </p>
  )
}
