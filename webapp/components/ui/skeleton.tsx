"use client"

import { useLayoutEffect, useRef, type RefObject } from "react"
import { cn } from "@/lib/utils"

const SKELETON_SHIMMER_DURATION_MS = 1600

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Deprecated / no-op: the directional "moving train" shimmer is now the default
   * for every skeleton. Kept so existing callers that pass `shimmer` still type-check.
   */
  shimmer?: boolean
}

/**
 * Sweeps the shimmer band across the element. Every instance starts at the document timeline's current phase: when a
 * provider replaces an identical loading tree, the new skeleton continues the existing sweep instead of restarting from
 * the left edge.
 */
function useSkeletonShimmer(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || typeof element.animate !== "function") return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const timelineTime = Number(document.timeline.currentTime ?? 0)
    const animation = element.animate([{ backgroundPosition: "-125% 0" }, { backgroundPosition: "225% 0" }], {
      duration: SKELETON_SHIMMER_DURATION_MS,
      delay: -(timelineTime % SKELETON_SHIMMER_DURATION_MS),
      easing: "linear",
      iterations: Infinity,
    })

    return () => animation.cancel()
  }, [ref])
}

/**
 * Skeleton placeholder. A muted base with a bright band that sweeps left → right on
 * a loop — a directional shimmer, not an opacity fade. The global
 * `.skeleton-shimmer` class owns the loop so it cannot disappear when Tailwind
 * regenerates arbitrary utilities during development.
 *
 * Decorative by default (`aria-hidden`): a single loading region announces "Loading"
 * once, rather than a screen reader crawling over dozens of placeholder blocks. Pass
 * `aria-hidden={false}` to opt a specific placeholder back in.
 */
function Skeleton({ className, shimmer: _shimmer, ...props }: SkeletonProps) {
  const ref = useRef<HTMLDivElement>(null)
  useSkeletonShimmer(ref)
  return <div ref={ref} aria-hidden="true" className={cn("skeleton-shimmer rounded-md", className)} {...props} />
}

/**
 * A placeholder for copy that is known before the data (a heading, a sentence): its words are laid out but not shown,
 * so the bars are the text's own line boxes, one bar per line, wherever it wraps and in every language. The page's
 * text then lands exactly where its bars were. Never for values, which are not known yet.
 */
function SkeletonText({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  useSkeletonShimmer(ref)
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn(
        "skeleton-shimmer select-none rounded-xs text-transparent box-decoration-clone [-webkit-box-decoration-break:clone]",
        className,
      )}
    >
      {children}
    </span>
  )
}

export { Skeleton, SkeletonText }
