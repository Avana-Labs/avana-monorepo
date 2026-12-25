"use client"

import { cn } from "@/lib/utils"

/** A live action-page value (amounts, balances, health factor, rates) shown as it is, at once. */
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
