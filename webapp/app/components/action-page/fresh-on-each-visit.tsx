"use client"

import { Fragment, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { actionOfHref, type ActionRef } from "@/app/lib/action-system/contracts"

// Two addresses of one action are one page (`?action=repay` on two pools' pages).
const sameAction = (a: ActionRef | null, b: ActionRef | null) => Boolean(a && b && a.product === b.product && a.kind === b.kind)

// A click counts for a few seconds only, so a same-page link on some other page never resets a form later.
let linkToSamePageAt = 0
const LINK_COUNTS_MS = 5_000

if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank") return
      const to = new URL(link.href, window.location.href)
      if (to.origin !== window.location.origin) return
      const there = `${to.pathname}${to.search}`
      const here = `${window.location.pathname}${window.location.search}`
      const [toAction, hereAction] = [actionOfHref(there), actionOfHref(here)]
      // A market page and an action on it share a pathname and are two pages.
      const samePage =
        toAction || hereAction
          ? sameAction(toAction, hereAction) && there !== here
          : to.pathname === window.location.pathname && to.search !== window.location.search
      if (samePage) linkToSamePageAt = Date.now()
    },
    true,
  )
}

export function FreshOnEachVisit({ children, query }: { children: ReactNode; query?: string }) {
  const { bfcacheId } = useRouter()
  const [visit, setVisit] = useState({ query, count: 0 })
  if (visit.query !== query) {
    const followedLink = Date.now() - linkToSamePageAt < LINK_COUNTS_MS
    setVisit({ query, count: followedLink ? visit.count + 1 : visit.count })
    linkToSamePageAt = 0
  }
  return <Fragment key={`${bfcacheId}:${visit.count}`}>{children}</Fragment>
}
