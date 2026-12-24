"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { whenPageIdle } from "@/app/components/deferred-render"
import { canLoadSpeculatively } from "@/app/lib/performance/speculative-loading"
import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"

/** The app's main pages, the likeliest next one first. */
export const WARM_PAGES = ["/", "/borrow", "/earn", "/loop", "/portfolio", "/umbrella", "/rewards", "/ask"] as const

/** At the latest this long (ms) after the page loads, on a page that never goes idle. */
const WARMUP_TIMEOUT_MS = 2_000

/** Next drops a page fetched whole after this long (its `staleTimes.static` default) and tells nobody. */
export const WARM_FOR_MS = 5 * 60_000

/** What shows a person is there: a page gone stale is fetched again on the next one, never in a tab nobody uses. */
const ACTIVITY = ["pointermove", "pointerdown", "keydown", "scroll"] as const

/**
 * Fetches the main pages behind the first one, data included, so moving between them waits for nothing (24 Dec: a
 * first click on Borrow took 1.5 s on the live app, the second 0.2 s). One that is too old, or dropped by a network
 * switch, is fetched again as soon as the person does anything.
 */
export function PageWarmup() {
  const router = useOptionalRouter()
  const pathname = usePathname()
  // The first page's own path is all that is read: later pages are already in hand.
  useEffect(() => {
    if (!router) return
    const dueAt = new Map<string, number>(WARM_PAGES.map((href) => [href, href === pathname ? Date.now() + WARM_FOR_MS : 0]))
    let lookAgainAt = 0
    const warm = () => {
      const now = Date.now()
      if (now < lookAgainAt || document.visibilityState !== "visible" || !canLoadSpeculatively()) return
      lookAgainAt = now + 1_000
      for (const [href, due] of dueAt) {
        if (now < due) continue
        dueAt.set(href, now + WARM_FOR_MS)
        router.prefetch(href, { kind: "full", onInvalidate: () => void dueAt.set(href, 0) })
      }
    }
    const cancel = whenPageIdle(() => {
      warm()
      if (canLoadSpeculatively()) void import("./warm-code").then(({ warmCode }) => warmCode())
      for (const event of ACTIVITY) window.addEventListener(event, warm, { passive: true })
    }, WARMUP_TIMEOUT_MS)
    return () => {
      cancel()
      for (const event of ACTIVITY) window.removeEventListener(event, warm)
    }
  }, [router])
  return null
}
