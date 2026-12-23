"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"

type Box = { x: number; y: number; w: number; h: number }

/**
 * A pill or underline that slides to the active tab. The container holds the tabs; the active one is the child marked
 * `aria-selected="true"`, `aria-checked="true"` or `data-active="true"`. Render `<span className="sliding-indicator"
 * style={style} />` inside the container (positioned relative): it lands on the first tab without moving, then slides,
 * with a small bounce, each time `activeKey` changes or the container resizes.
 */
export function useSlidingIndicator<T extends HTMLElement>(activeKey: unknown) {
  const containerRef = useRef<T | null>(null)
  // The container as state too: in a dialog or popover it attaches after this hook first runs.
  const [container, setContainer] = useState<T | null>(null)
  const attach = useCallback((node: T | null) => {
    containerRef.current = node
    setContainer(node)
  }, [])
  const [box, setBox] = useState<Box | null>(null)
  // The first placement lands without sliding; every move after it slides.
  const [settled, setSettled] = useState(false)
  // A move from a resize (the window, a breakpoint, a language) jumps; only a new active tab slides. Dragging the window
  // narrower made the header's pill glide and bounce behind its tab (Josue, 23 Dec 2026).
  const [jump, setJump] = useState(false)

  const measure = useCallback((fromResize: boolean) => {
    const container = containerRef.current
    const active = container?.querySelector<HTMLElement>(
      '[aria-selected="true"], [aria-checked="true"], [data-active="true"]',
    )
    if (!container || !active) {
      setBox(null)
      return
    }
    setJump(fromResize)
    const next = { x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth, h: active.offsetHeight }
    setBox((current) =>
      current && current.x === next.x && current.y === next.y && current.w === next.w && current.h === next.h
        ? current
        : next,
    )
  }, [])

  useLayoutEffect(() => {
    measure(false)
  }, [activeKey, container, measure])

  useLayoutEffect(() => {
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measure(true))
    observer.observe(container)
    // Each tab too: a new language changes the tabs' widths inside a container that keeps its own.
    for (const child of Array.from(container.children)) observer.observe(child)
    // A switch between English and Arabic flips the row without resizing anything: the pill stayed where the tab was
    // in the old direction (23 Dec review). Measure again when the page's direction or language changes.
    const flips = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => measure(true))
    flips?.observe(document.documentElement, { attributes: true, attributeFilter: ["dir", "lang"] })
    return () => {
      observer.disconnect()
      flips?.disconnect()
    }
  }, [container, measure])

  useEffect(() => {
    if (!box || settled) return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [box, settled])
  const instant = !settled || jump

  const style: CSSProperties = box
    ? { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }
    : { opacity: 0 }
  return { containerRef: attach, style, box, instant, ready: box !== null }
}
