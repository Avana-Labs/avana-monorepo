"use client"

import { Fragment, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"

// A followed link that stays on the page's path but changes its query (a quick action to Borrow while a Borrow receipt
// shows). Set by a click on such a link, read when the page draws the new address. A form that changes the query
// itself (a picker's router.replace) clicks no link, so its form is kept. A click counts for a few seconds only, so a
// same-page link on some other page never resets a form later.
let linkToSamePageAt = 0
const LINK_COUNTS_MS = 5_000

if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank") return
      const to = new URL(link.href, window.location.href)
      if (to.origin === window.location.origin && to.pathname === window.location.pathname && to.search !== window.location.search) {
        linkToSamePageAt = Date.now()
      }
    },
    true,
  )
}

/**
 * An action opened by a link starts fresh: its form, step and receipt are new. The router keeps visited pages alive
 * hidden, so without this a closed receipt, or the market picked last time, came back on the next link to the same
 * action. Back and forward still find the action as it was left.
 *
 * `query` is the page's address query, from the page: a link that changes only the query keeps the page's router id, so
 * a change of query that a link click asked for starts the action fresh too.
 */
export function FreshOnEachVisit({ children, query }: { children: ReactNode; query?: string }) {
  const { bfcacheId } = useRouter()
  const [visit, setVisit] = useState({ query, count: 0 })
  if (visit.query !== query) {
    // Adjusting state while rendering: the new query and its fresh key land in the same paint.
    const followedLink = Date.now() - linkToSamePageAt < LINK_COUNTS_MS
    setVisit({ query, count: followedLink ? visit.count + 1 : visit.count })
    linkToSamePageAt = 0
  }
  return <Fragment key={`${bfcacheId}:${visit.count}`}>{children}</Fragment>
}
