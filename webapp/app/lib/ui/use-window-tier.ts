"use client"

import { startTransition, useEffect, useState, useSyncExternalStore } from "react"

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

function readTier(): WindowTier | null {
  if (typeof window.matchMedia !== "function") return null
  let tier: WindowTier = "phone"
  for (const [name, query] of QUERIES) if (window.matchMedia(query).matches) tier = name
  return tier
}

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

export function shownFrom(tier: WindowTier | null, from: Exclude<WindowTier, "phone">): boolean {
  return tier === null || WINDOW_TIERS.indexOf(tier) >= WINDOW_TIERS.indexOf(from)
}

export function shownBelow(tier: WindowTier | null, below: Exclude<WindowTier, "phone">): boolean {
  return tier === null || WINDOW_TIERS.indexOf(tier) < WINDOW_TIERS.indexOf(below)
}
