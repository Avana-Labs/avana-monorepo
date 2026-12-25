"use client"

import * as React from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

type UseProgressiveRevealOptions = {
  total: number
  chunkSize?: number
  initialCount?: number
  revealDelayMs?: number
  rootMargin?: string
  resetKey?: unknown
}

type ProgressiveReveal = {
  visibleCount: number
  hasMore: boolean
  isRevealing: boolean
  sentinelRef: React.RefObject<HTMLDivElement>
}

/** Reveal-on-scroll in place of pagination. Data is expected to already be in memory — this only controls how much of it is rendered. */
const RENDER_ALL_BELOW = 120

export function useProgressiveReveal({
  total,
  chunkSize = 12,
  initialCount,
  revealDelayMs = 350,
  rootMargin = "200px 0px",
  resetKey,
}: UseProgressiveRevealOptions): ProgressiveReveal {
  const base = total <= RENDER_ALL_BELOW ? Math.max(1, total) : Math.max(1, initialCount ?? chunkSize)
  const [visibleCount, setVisibleCount] = React.useState(base)
  const [isRevealing, setIsRevealing] = React.useState(false)
  const sentinelRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    setVisibleCount(base)
    setIsRevealing(false)
  }, [resetKey, base])

  const hasMore = visibleCount < total

  React.useEffect(() => {
    if (!hasMore) return
    const element = sentinelRef.current
    if (!element) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsRevealing(true)
        }
      },
      { rootMargin },
    )

    observer.observe(element)
    return () => observer.disconnect()
  }, [hasMore, rootMargin, visibleCount])

  React.useEffect(() => {
    if (!isRevealing) return
    const timer = setTimeout(() => {
      setVisibleCount((current) => Math.min(total, current + chunkSize))
      setIsRevealing(false)
    }, revealDelayMs)
    return () => clearTimeout(timer)
  }, [isRevealing, chunkSize, total, revealDelayMs])

  return { visibleCount, hasMore, isRevealing, sentinelRef }
}

export function RevealSentinel({
  sentinelRef,
  active,
  className,
}: {
  sentinelRef: React.RefObject<HTMLDivElement>
  active: boolean
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <div ref={sentinelRef} aria-hidden={!active} className={className ?? "flex items-center justify-center py-8"}>
      {active ? (
        <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <span className="size-4 animate-spin rounded-full border-2 border-border border-t-foreground/70" />
          {t("Loading more")}
        </span>
      ) : null}
    </div>
  )
}
