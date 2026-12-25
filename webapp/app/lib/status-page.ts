"use client"

import { useEffect, useState } from "react"
import type { SiteHealth } from "@/app/lib/site-health"
import { SITE_LINKS } from "@/app/components/site-chrome/site-links"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"

/** The public status page's JSON feed (Better Stack, CORS open): the same state status.avana.cc shows. */
export const STATUS_PAGE_FEED = `${SITE_LINKS.status}/index.json`
/** A health light, not an alarm: every open tab asks, so it asks seldom. */
const POLL_MS = 5 * 60_000
const RANK: Record<SiteHealth, number> = { operational: 0, degraded: 1, outage: 2 }

/** The status page's `aggregate_state` as the footer's health; null when the feed says nothing we know. */
export function statusPageHealth(feed: unknown): SiteHealth | null {
  const state = (feed as { data?: { attributes?: { aggregate_state?: unknown } } } | null)?.data?.attributes?.aggregate_state
  if (state === "operational") return "operational"
  if (state === "degraded" || state === "maintenance") return "degraded"
  if (state === "downtime") return "outage"
  return null
}

/** The worse of two health readings; a missing one changes nothing. */
export function worseHealth(a: SiteHealth | null, b: SiteHealth | null): SiteHealth | null {
  if (!a) return b
  if (!b) return a
  return RANK[a] >= RANK[b] ? a : b
}

/** The status page's state, read when `enabled` and again every five minutes while the tab is visible. */
export function useStatusPageHealth(enabled: boolean): SiteHealth | null {
  const [health, setHealth] = useState<SiteHealth | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    let last = -Infinity
    const read = async () => {
      if (typeof document !== "undefined" && document.hidden) return
      // Coming back to the tab ticks too: a reading under five minutes old still stands.
      if (Date.now() - last < POLL_MS - 1_000) return
      try {
        const res = await fetch(STATUS_PAGE_FEED, { cache: "no-store" })
        if (!res.ok) return
        const next = statusPageHealth(await res.json())
        last = Date.now()
        if (live && next) setHealth(next)
      } catch {
        // The feed being unreachable says nothing about Avana: keep the last reading.
      }
    }
    void read()
    const stop = everyWhileVisible(() => void read(), POLL_MS)
    return () => {
      live = false
      stop()
    }
  }, [enabled])
  return health
}
