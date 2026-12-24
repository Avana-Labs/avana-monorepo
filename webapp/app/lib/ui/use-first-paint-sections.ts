"use client"

import { startTransition, useEffect, useState, useSyncExternalStore } from "react"

/** How many more sections each idle moment adds: a few rows' work, so a phone never freezes on the rest at once. */
const STEP = 2
/** A busy page still gets its next sections within this long. */
const IDLE_TIMEOUT_MS = 800

const never = () => () => undefined

/** How many leading sections it takes to list `rows` rows: whole sections only, so a section never grows once shown. */
export function sectionsForRows(rowCounts: readonly number[], rows: number): number {
  let listed = 0
  const index = rowCounts.findIndex((count) => (listed += count) >= rows)
  return index < 0 ? rowCounts.length : index + 1
}

/**
 * How many of a long page's sections to draw. A page opened by address starts with `first` of them, in the server's
 * HTML and through hydration, and draws the rest in idle moments, or all at once on the first scroll, press or key; the
 * caller holds the others' exact room meanwhile. A page reached inside the app draws them all from its first render, so
 * going back returns to the same scroll position.
 */
export function useFirstPaintSections(first: number, total: number): number {
  // True on the server and in the hydrating render only.
  const fromServer = useSyncExternalStore(never, () => false, () => true)
  const [shown, setShown] = useState(() => (fromServer ? first : Number.POSITIVE_INFINITY))
  const waiting = shown < total

  useEffect(() => {
    if (!waiting) return
    const more = () => startTransition(() => setShown((count) => count + STEP))
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(more, { timeout: IDLE_TIMEOUT_MS })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(more, 200)
    return () => window.clearTimeout(id)
  }, [shown, waiting])

  useEffect(() => {
    if (!waiting) return
    const all = () => setShown(Number.POSITIVE_INFINITY)
    const events = ["scroll", "pointerdown", "keydown"] as const
    const options = { capture: true, passive: true } as const
    for (const name of events) window.addEventListener(name, all, options)
    return () => {
      for (const name of events) window.removeEventListener(name, all, options)
    }
  }, [waiting])

  return Math.min(shown, total)
}
