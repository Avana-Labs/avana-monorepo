"use client"

import { useCallback } from "react"
import { useRouter } from "next/navigation"
import { NAV_BACK } from "@/app/components/page-transition"
import { actionLinkState } from "@/app/lib/action-system/action-links"

/** The page this action was opened from: kept with its link (action-links.ts), or an old link's `return`. */
export function actionReturnParams(): { return?: string } {
  if (typeof window === "undefined") return {}
  const value =
    actionLinkState(`${window.location.pathname}${window.location.search}`)?.return ??
    new URLSearchParams(window.location.search).get("return")
  return value ? { return: value } : {}
}

type NavigationEntries = { currentEntry: { index: number } | null; entries(): { url: string | null }[] }

/** Whether the tab's previous page is `href` (read where the browser lists its history entries; false elsewhere). */
export function previousPageIs(href: string): boolean {
  const navigation = (window as Window & { navigation?: NavigationEntries }).navigation
  const index = navigation?.currentEntry?.index
  if (!navigation || index === undefined || index < 1) return false
  const url = navigation.entries()[index - 1]?.url
  if (!url) return false
  const previous = new URL(url)
  const wanted = new URL(href, window.location.origin)
  return previous.origin === wanted.origin && previous.pathname + previous.search === wanted.pathname + wanted.search
}

/** Leaves a full action page for where it was opened from: the `return` page it was launched with, else the previous page in this tab, else the product's default page. An embedded action (a sidebar) never leaves its page. */
export function useActionClose(closeHref: string | undefined, embedded = false) {
  const router = useRouter()
  return useCallback(() => {
    if (!embedded && typeof window !== "undefined") {
      if (actionReturnParams().return && closeHref) {
        // Back to the page it was opened from, so the browser's Back then leaves that page, never reopens the form.
        if (previousPageIs(closeHref)) router.back()
        else router.push(closeHref, { transitionTypes: [NAV_BACK] })
        return
      }
      if (window.history.length > 1) {
        router.back()
        return
      }
    }
    if (closeHref) router.push(closeHref, { transitionTypes: [NAV_BACK] })
  }, [closeHref, embedded, router])
}
