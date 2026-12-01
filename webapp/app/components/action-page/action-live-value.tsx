"use client"

import { cn } from "@/lib/utils"

/**
 * A live action-page value (amounts, balances, health factor, rates) shown as it is, at once.
 *
 * These values change on every keystroke while a user types an amount. A count-up from the
 * previous value (or from zero on mount) kept the numbers rolling after the user had stopped
 * typing, so each value now renders its final text immediately, as the chart headlines do.
 * `durationMs`, `disabled` and `animateOnMount` are accepted for existing call sites and ignored.
 */
export function AnimatedTextValue({
  text,
  className,
  ariaLive,
  ariaAtomic = true,
}: {
  text: string
  className?: string
  durationMs?: number
  disabled?: boolean
  animateOnMount?: boolean
  ariaLive?: "off" | "polite" | "assertive"
  ariaAtomic?: boolean
}) {
  return (
    <span aria-live={ariaLive} aria-atomic={ariaAtomic} className={cn("inline-block", className)}>
      {text}
    </span>
  )
}
