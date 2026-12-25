"use client"

import { Analytics } from "@vercel/analytics/next"
import { SpeedInsights } from "@vercel/speed-insights/next"
import { withoutShareToken } from "@/app/lib/analytics/share-address"

const hideShareToken = <Event extends { url: string }>(event: Event): Event => ({ ...event, url: withoutShareToken(event.url) })

/** Vercel's visit and speed counts. A shared chat's address opens the chat, so its secret part never goes to them. */
export function SiteAnalytics() {
  return (
    <>
      <Analytics beforeSend={hideShareToken} />
      <SpeedInsights beforeSend={hideShareToken} />
    </>
  )
}
