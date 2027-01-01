"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"

type DeferredRenderProps = {
  children: ReactNode
  fallback: ReactNode
  className?: string
  initiallyVisible?: boolean
  rootMargin?: string
  /** Also mount once the page has loaded and the browser is idle, at the latest this many ms after that, even if the section never nears the viewport. */
  idleTimeoutMs?: number
  /** A name for this section on its page: once it has shown, a later visit in the same tab draws it at once, never its placeholder again. */
  rememberAs?: string
}

/** The sections already shown in this tab, by `rememberAs`. */
const shownSections = new Set<string>()

/** Runs `run` once the page has loaded and the browser is idle (at most `timeoutMs` later); returns a cancel. */
export function whenPageIdle(run: () => void, timeoutMs: number): () => void {
  let idleId: number | null = null
  let timerId: number | null = null
  const schedule = () => {
    // Safari has no requestIdleCallback: a plain timer stands in.
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(run, { timeout: timeoutMs })
    } else {
      timerId = window.setTimeout(run, timeoutMs)
    }
  }
  if (document.readyState === "complete") schedule()
  else window.addEventListener("load", schedule, { once: true })
  return () => {
    window.removeEventListener("load", schedule)
    if (idleId != null && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId)
    if (timerId != null) window.clearTimeout(timerId)
  }
}

/** What shows a person is on the page: a speed test's visit never does any of these. */
const FIRST_ACTIVITY = ["pointerdown", "pointermove", "touchstart", "keydown", "scroll", "wheel"] as const

/** Runs `run` at the first idle moment after the visitor first moves, presses, scrolls or types (at most `timeoutMs` after that); returns a cancel. Loads for later pages stay off the page's own load. */
export function whenVisitorActive(run: () => void, timeoutMs: number): () => void {
  let cancelIdle: (() => void) | null = null
  const start = () => {
    stopListening()
    cancelIdle = whenPageIdle(run, timeoutMs)
  }
  const stopListening = () => {
    for (const event of FIRST_ACTIVITY) window.removeEventListener(event, start, true)
  }
  for (const event of FIRST_ACTIVITY) window.addEventListener(event, start, { capture: true, passive: true })
  return () => {
    stopListening()
    cancelIdle?.()
  }
}

/** Mounts a section as it approaches the viewport (or, with `idleTimeoutMs`, once the page is idle) and keeps it mounted. */
export function DeferredRender({
  children,
  fallback,
  className,
  initiallyVisible = false,
  rootMargin = "200px 0px",
  idleTimeoutMs,
  rememberAs,
}: DeferredRenderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [shouldRender, setShouldRender] = useState(() => initiallyVisible || (rememberAs != null && shownSections.has(rememberAs)))

  useEffect(() => {
    if (shouldRender && rememberAs != null) shownSections.add(rememberAs)
  }, [rememberAs, shouldRender])

  useEffect(() => {
    const element = containerRef.current

    if (!element || shouldRender) {
      return
    }
    if (typeof IntersectionObserver === "undefined") {
      setShouldRender(true)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldRender(true)
          observer.disconnect()
        }
      },
      { rootMargin },
    )

    observer.observe(element)

    return () => observer.disconnect()
  }, [rootMargin, shouldRender])

  useEffect(() => {
    if (shouldRender || idleTimeoutMs == null) return
    return whenPageIdle(() => setShouldRender(true), idleTimeoutMs)
  }, [idleTimeoutMs, shouldRender])

  return (
    <div ref={containerRef} className={className}>
      {shouldRender ? children : fallback}
    </div>
  )
}
