"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { flushSync } from "react-dom"

type Box = { x: number; y: number; w: number; h: number }

export function useSlidingIndicator<T extends HTMLElement>(activeKey: unknown) {
  const containerRef = useRef<T | null>(null)
  // The container as state too: in a dialog or popover it attaches after this hook first runs.
  const [container, setContainer] = useState<T | null>(null)
  const attach = useCallback((node: T | null) => {
    containerRef.current = node
    setContainer(node)
  }, [])
  const [box, setBox] = useState<Box | null>(null)
  const [settled, setSettled] = useState(false)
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

  // The container its ResizeObserver has measured once. Until then the observer's first callback, which comes after the
  // browser's own layout and before the frame paints, places the indicator: measuring in a layout effect instead forced
  // a layout of the whole page in the middle of hydration.
  const observed = useRef<T | null>(null)

  useLayoutEffect(() => {
    const node = containerRef.current
    if (node && observed.current !== node && typeof ResizeObserver !== "undefined") return
    measure(false)
  }, [activeKey, container, measure])

  useLayoutEffect(() => {
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      if (observed.current === container) return measure(true)
      observed.current = container
      flushSync(() => measure(true))
    })
    observer.observe(container)
    for (const child of Array.from(container.children)) observer.observe(child)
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
