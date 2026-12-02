"use client"

import { useCallback } from "react"
import { useRouter } from "next/navigation"
import { NAV_BACK } from "@/app/components/page-transition"

/**
 * The `return` the action page was opened with (the page that launched it), kept when the page moves between its own
 * steps so closing still lands there. Empty when the page was opened without one.
 */
export function actionReturnParams(): { return?: string } {
  if (typeof window === "undefined") return {}
  const value = new URLSearchParams(window.location.search).get("return")
  return value ? { return: value } : {}
}

/**
 * Leaves a full action page for where it was opened from: the `return` page it was launched with, else the previous
 * page in this tab, else the product's default page. An embedded action (a sidebar) never leaves its page.
 */
export function useActionClose(closeHref: string | undefined, embedded = false) {
  const router = useRouter()
  return useCallback(() => {
    if (!embedded && typeof window !== "undefined") {
      if (actionReturnParams().return && closeHref) {
        router.push(closeHref, { transitionTypes: [NAV_BACK] })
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
