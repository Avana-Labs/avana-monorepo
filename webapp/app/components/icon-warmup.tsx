"use client"

import { useEffect } from "react"
import { whenPageIdle } from "@/app/components/deferred-render"
import { allLocalIconSrcs } from "@/app/lib/local-asset-icons"

/** At the latest this long (ms) after the page loads, on a page that never goes idle. */
const WARMUP_TIMEOUT_MS = 4_000

/** Kept for the tab's life: an icon nothing holds may be dropped from memory and decoded again. */
const held: HTMLImageElement[] = []

/** Loads and decodes every icon the app can draw, once per tab, so no later page, picker or dialog waits for one. */
export function warmIcons() {
  if (held.length > 0) return
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
  for (const src of allLocalIconSrcs()) {
    const image = new Image()
    image.fetchPriority = "low"
    image.src = src
    void image.decode?.().catch(() => undefined)
    held.push(image)
  }
}

/** Behind the first page: about 400 KB on a first visit, from the browser's own cache for a year after. */
export function IconWarmup() {
  useEffect(() => whenPageIdle(warmIcons, WARMUP_TIMEOUT_MS), [])
  return null
}
