"use client"

import { lazy, Suspense, useSyncExternalStore, type ComponentProps, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { mono, ShimmerLabel } from "@/lib/surfaces"
import type { OrbState } from "thinking-orbs"

// The orb draws on a canvas: its code loads only once something is thinking, never with the page.
const ThinkingOrb = lazy(() => import("thinking-orbs").then((mod) => ({ default: mod.ThinkingOrb })))

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"
const subscribeReducedMotion = (onChange: () => void) => {
  const query = window.matchMedia?.(REDUCED_MOTION)
  query?.addEventListener("change", onChange)
  return () => query?.removeEventListener("change", onChange)
}

/** Avana's purple, for the orb's ink. */
const ORB_INK = "#978EFF"

// assistant-ui "Thinking indicator" element: a live status line naming what the agent is doing,
// with an optional elapsed time. A small dotted orb in Avana's purple turns beside a shimmering
// label; each new label rises in out of a blur.
export function ThinkingIndicator({
  label,
  elapsed,
  orb = "working",
  mark,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children" | "label" | "elapsed"> & {
  label: string
  elapsed?: string
  /** The orb's motion for this stage of the work. */
  orb?: OrbState
  /** Drawn in the orb's place when given. */
  mark?: ReactNode
}) {
  // Visitors who ask for less motion see the orb still.
  const still = useSyncExternalStore(
    subscribeReducedMotion,
    () => Boolean(window.matchMedia?.(REDUCED_MOTION).matches),
    () => false,
  )
  const dot = (
    <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none" />
  )
  return (
    <div
      data-slot="thinking-indicator"
      className={cn("text-foreground/55 flex items-center gap-2.5 text-sm", className)}
      {...props}
    >
      {mark ?? (
        <span aria-hidden className="inline-flex size-5 shrink-0 items-center justify-center">
          <Suspense fallback={dot}>
            <ThinkingOrb state={orb} size={20} color={ORB_INK} paused={still} />
          </Suspense>
        </span>
      )}
      <ShimmerLabel key={label} className="text-swap-in relative inline-block leading-none">
        {label}
      </ShimmerLabel>
      {elapsed !== undefined && <span className={cn(mono, "text-foreground/30 tabular-nums")}>{elapsed}</span>}
    </div>
  )
}
