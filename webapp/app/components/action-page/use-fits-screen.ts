"use client"

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"

/**
 * The lowest point on screen an action's content may reach: the window's bottom less the desktop footer's room (the
 * page's own `scroll-padding-bottom`, globals.css), or the bottom of a scroll box around it (a phone sheet), whichever
 * is higher.
 */
export function usableBottom(element: HTMLElement): number {
  const root = document.documentElement
  let bottom = window.innerHeight - (Number.parseFloat(getComputedStyle(root).scrollPaddingBottom) || 0)
  for (let node = element.parentElement; node && node !== document.body && node !== root; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.overflowY !== "auto" && style.overflowY !== "scroll") continue
    bottom = Math.min(bottom, node.getBoundingClientRect().bottom - (Number.parseFloat(style.paddingBottom) || 0))
  }
  return bottom
}

/** How far `element` runs past the usable bottom of its screen, in px (0 or less when it fits). */
export function overflowPastScreen(element: HTMLElement): number {
  return element.getBoundingClientRect().bottom - usableBottom(element)
}

/** A phone's address bar showing or hiding changes the height by less than this: it does not re-fit the review. */
const HEIGHT_STEP_PX = 120

let lastWidth = -1
let lastHeight = -1
let snapshot = ""
function viewportSnapshot(): string {
  const width = window.innerWidth
  const height = window.innerHeight
  if (width !== lastWidth || Math.abs(height - lastHeight) >= HEIGHT_STEP_PX) {
    lastWidth = width
    lastHeight = height
    snapshot = `${width}x${height}`
  }
  return snapshot
}
function subscribeViewport(onChange: () => void) {
  window.addEventListener("resize", onChange)
  return () => window.removeEventListener("resize", onChange)
}

/** The attribute that marks the whole of what must fit on screen (a review stage, title to buttons). */
export const FIT_ROOT_ATTRIBUTE = "data-action-fit"

/**
 * The fold level that makes the content around the returned `ref` (its closest `[data-action-fit]` ancestor, else the
 * element itself) fit between where it starts and the usable bottom of the screen: measured, never guessed. Whenever
 * `key` (what the content lists) or the window's size changes, it starts again at level 0 (everything flat); a layout
 * effect measures each render before it paints and raises the level one step while the content still runs past the
 * screen, up to `maxLevel`. Content that grows past the screen afterwards (a card that loads its figures) raises it the
 * same way. While `paused` (the reader opened "Show more", which grows it on purpose) it holds its level. Disabled, 0.
 */
export function useFitsScreen<T extends HTMLElement>(
  enabled: boolean,
  key: string,
  { maxLevel, paused = false }: { maxLevel: number; paused?: boolean },
) {
  const ref = useRef<T>(null)
  const viewport = useSyncExternalStore(subscribeViewport, viewportSnapshot, () => "")
  const measureKey = `${viewport}#${key}`
  const [fit, setFit] = useState<{ key: string; level: number; settled: boolean } | null>(null)
  // A change of content or window starts again flat, unless the reader holds "Show more" open.
  const current = fit && (fit.key === measureKey || paused) ? fit : { key: measureKey, level: 0, settled: false }
  // The root is found from this component's own element, attached before its layout effects run (a parent's ref is not).
  const root = () => (ref.current?.closest<HTMLElement>(`[${FIT_ROOT_ATTRIBUTE}]`) ?? ref.current) || null
  useLayoutEffect(() => {
    const element = root()
    if (!enabled || current.settled || paused || !element) return
    const raise = overflowPastScreen(element) > 0.5 && current.level < maxLevel
    setFit({ key: measureKey, level: raise ? current.level + 1 : current.level, settled: !raise })
  })
  const watching = enabled && current.settled && !paused && current.level < maxLevel
  useLayoutEffect(() => {
    const element = root()
    if (!watching || !element || typeof ResizeObserver === "undefined") return undefined
    const observer = new ResizeObserver(() => {
      if (overflowPastScreen(element) > 0.5) setFit({ key: measureKey, level: current.level, settled: false })
    })
    observer.observe(element)
    return () => observer.disconnect()
    // `root` reads the ref only; `current.level` is part of the state that `watching` and `measureKey` follow.
  }, [watching, measureKey, current.level])
  return { ref, level: enabled ? current.level : 0 }
}
