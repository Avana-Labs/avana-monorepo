"use client"

import { useEffect } from "react"

let started = false

/**
 * Fetches the review, processing and receipt stages once the form is idle, so moving between them never shows the
 * loading card for a moment: a confirmed swap blinked to a small card before its receipt (B1z5, 15 Dec Sepolia run).
 */
export function usePreloadActionStages() {
  useEffect(() => {
    if (started) return
    started = true
    const load = () => {
      void import("@/app/components/action-page/action-review-stage")
      void import("@/app/components/action-page/action-processing-stage")
      void import("@/app/components/action-page/action-success-stage")
    }
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback
    if (idle) idle(load)
    else window.setTimeout(load, 1_500)
  }, [])
}
