"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"

type DeferredRenderProps = {
  children: ReactNode
  fallback: ReactNode
  className?: string
  initiallyVisible?: boolean
  rootMargin?: string
}

/** Mounts a section as it approaches the viewport and keeps it mounted. */
export function DeferredRender({
  children,
  fallback,
  className,
  initiallyVisible = false,
  rootMargin = "200px 0px",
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

  return (
    <div ref={containerRef} className={className}>
      {shouldRender ? children : fallback}
    </div>
  )
}
