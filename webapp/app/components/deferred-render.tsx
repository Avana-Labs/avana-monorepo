"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"

type DeferredRenderProps = {
  children: ReactNode
  fallback: ReactNode
  className?: string
  initiallyVisible?: boolean
  rootMargin?: string
  /**
   * Also mount once the page has loaded and the browser is idle, at the latest this many ms after that, even if the
   * section never nears the viewport. Without it the section waits for the viewport alone, and a page nobody scrolls
   * (a full-page screenshot, a reader who stops halfway) keeps the fallback for good.
   */
  idleTimeoutMs?: number
}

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

/** Mounts a section as it approaches the viewport (or, with `idleTimeoutMs`, once the page is idle) and keeps it mounted. */
export function DeferredRender({
  children,
  fallback,
  className,
  initiallyVisible = false,
  rootMargin = "200px 0px",
  idleTimeoutMs,
}: DeferredRenderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [shouldRender, setShouldRender] = useState(initiallyVisible)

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
