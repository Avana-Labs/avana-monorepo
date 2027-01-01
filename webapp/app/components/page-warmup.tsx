"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { whenVisitorActive } from "@/app/components/deferred-render"
import { canLoadSpeculatively } from "@/app/lib/performance/speculative-loading"
import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"

export const WARM_PAGES = ["/", "/borrow", "/earn", "/leverage", "/portfolio", "/umbrella", "/rewards", "/ask"] as const

/** At the latest this long (ms) after the visitor first moves, on a page that never goes idle. */
const WARMUP_TIMEOUT_MS = 2_000

/** Next drops a page fetched whole after this long (its `staleTimes.static` default) and tells nobody. */
export const WARM_FOR_MS = 5 * 60_000

/** What shows a person is there: a page gone stale is fetched again on the next one, never in a tab nobody uses. */
const ACTIVITY = ["pointermove", "pointerdown", "keydown", "scroll"] as const

export function PageWarmup() {
  const router = useOptionalRouter()
  const pathname = usePathname()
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
    // Once the visitor is active: the page's own load fetches no other page, and a link's hover or touch still fetches its page first.
    const cancel = whenVisitorActive(() => {
      warm()
      if (canLoadSpeculatively()) void import("./warm-code").then(({ warmCode }) => warmCode(undefined, window.location.pathname))
      for (const event of ACTIVITY) window.addEventListener(event, warm, { passive: true })
    }, WARMUP_TIMEOUT_MS)
    return () => {
      cancel()
      for (const event of ACTIVITY) window.removeEventListener(event, warm)
    }
  }, [router])
  return null
}
