"use client"

import { useEffect, useState } from "react"
import type { SiteHealth } from "@/app/lib/site-health"
import { SITE_LINKS } from "@/app/components/site-chrome/site-links"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { whenPageIdle } from "@/app/components/deferred-render"

/** The public status page's JSON feed (Better Stack, CORS open): the same state status.avana.cc shows. */
export const STATUS_PAGE_FEED = `${SITE_LINKS.status}/index.json`
/** A health light, not an alarm: every open tab asks, so it asks seldom. */
const POLL_MS = 5 * 60_000
/** At the latest this long (ms) after the page loads, on a page that never goes idle. */
const FIRST_READ_IDLE_MS = 5_000
const RANK: Record<SiteHealth, number> = { operational: 0, degraded: 1, outage: 2 }

export function statusPageHealth(feed: unknown): SiteHealth | null {
  const state = (feed as { data?: { attributes?: { aggregate_state?: unknown } } } | null)?.data?.attributes?.aggregate_state
  if (state === "operational") return "operational"
  if (state === "degraded" || state === "maintenance") return "degraded"
  if (state === "downtime") return "outage"
  return null
}

export function worseHealth(a: SiteHealth | null, b: SiteHealth | null): SiteHealth | null {
  if (!a) return b
  if (!b) return a
  return RANK[a] >= RANK[b] ? a : b
}

export function useStatusPageHealth(enabled: boolean): SiteHealth | null {
  const [health, setHealth] = useState<SiteHealth | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    let last = -Infinity
    const read = async () => {
      if (typeof document !== "undefined" && document.hidden) return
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
    // The first reading waits for the page's load and an idle moment: until then the light shows its default.
    const cancelFirst = whenPageIdle(() => void read(), FIRST_READ_IDLE_MS)
    const stop = everyWhileVisible(() => void read(), POLL_MS)
    return () => {
      live = false
      cancelFirst()
      stop()
    }
  }, [enabled])
  return health
}
