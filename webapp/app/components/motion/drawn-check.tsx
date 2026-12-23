import { cn } from "@/lib/utils"

/**
 * A tick that draws itself on when `drawn` turns true, and wipes off when it turns false. `drawIn` draws it as it
 * appears too, for a tick that mounts already done (a confirmed receipt, a finished step).
 */
export function DrawnCheck({
  drawn,
  drawIn = false,
  className,
  strokeWidth = 2.6,
}: {
  drawn: boolean
  drawIn?: boolean
  className?: string
  strokeWidth?: number
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className={cn("drawn-check", className)}
      data-drawn={drawn ? "true" : "false"}
      data-draw-in={drawIn || undefined}
    >
      <path
        d="m5.5 12.5 4 4 9-9"
        pathLength={1}
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A chevron for a control that opens a menu: it turns over while the menu is open (`.chevron-turn`). */
export function MenuChevron({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={cn("chevron-turn size-3.5 shrink-0", className)}>
      <path d="m7 9.5 5 5 5-5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
