"use client"

import { startTransition, useEffect, useState, useSyncExternalStore } from "react"

/** Tailwind's breakpoints: the window is `phone` below 640px, then `sm`, `md` (768), `lg` (1024), `xl` (1280). */
export const WINDOW_TIERS = ["phone", "sm", "md", "lg", "xl"] as const
export type WindowTier = (typeof WINDOW_TIERS)[number]

const MIN_WIDTH_PX: Record<Exclude<WindowTier, "phone">, number> = { sm: 640, md: 768, lg: 1024, xl: 1280 }
const QUERIES = (Object.keys(MIN_WIDTH_PX) as (keyof typeof MIN_WIDTH_PX)[]).map(
  (tier) => [tier, `(min-width: ${MIN_WIDTH_PX[tier]}px)`] as const,
)

const never = () => () => undefined

function subscribe(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => undefined
  const lists = QUERIES.map(([, query]) => window.matchMedia(query))
  for (const list of lists) list.addEventListener("change", listener)
  return () => {
    for (const list of lists) list.removeEventListener("change", listener)
  }
}

/** The tier now; null where the window cannot say (no `matchMedia`). */
function readTier(): WindowTier | null {
  if (typeof window.matchMedia !== "function") return null
  let tier: WindowTier = "phone"
  for (const [name, query] of QUERIES) if (window.matchMedia(query).matches) tier = name
  return tier
}

/**
 * The window's width tier, for a part that draws only the layout its window shows instead of every layout with CSS
 * hiding the rest (a hidden layout still costs its elements on every visit).
 *
 * `null` means "draw every layout": on the server, and in the page that adopts the server's HTML until it is idle, so
 * the HTML matches and loading does no extra work. A page opened inside the app knows its tier from its first render.
 * It follows the window when it is resized.
 */
export function useWindowTier(): WindowTier | null {
  // True on the server and in the hydrating render only.
  const hydrating = useSyncExternalStore(never, () => false, () => true)
  const [every, setEvery] = useState(hydrating)
  const tier = useSyncExternalStore(subscribe, readTier, () => null)

  useEffect(() => {
    if (!every) return
    const settle = () => startTransition(() => setEvery(false))
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(settle, { timeout: 2_000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(settle, 500)
    return () => window.clearTimeout(id)
  }, [every])

  return every ? null : tier
}

/** Whether a layout shown from `from` up (Tailwind's `hidden {from}:block`) is on screen; every layout while `tier` is null. */
export function shownFrom(tier: WindowTier | null, from: Exclude<WindowTier, "phone">): boolean {
  return tier === null || WINDOW_TIERS.indexOf(tier) >= WINDOW_TIERS.indexOf(from)
}

/** Whether a layout shown below `below` (Tailwind's `{below}:hidden`) is on screen; every layout while `tier` is null. */
export function shownBelow(tier: WindowTier | null, below: Exclude<WindowTier, "phone">): boolean {
  return tier === null || WINDOW_TIERS.indexOf(tier) < WINDOW_TIERS.indexOf(below)
}
