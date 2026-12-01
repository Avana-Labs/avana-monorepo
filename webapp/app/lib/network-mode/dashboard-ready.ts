"use client"

import { useEffect } from "react"

/**
 * Readiness of the Dashboard a network switch lands on. The switch overlay stays until the
 * Dashboard reports its first complete render for the new mode (or the switch times out).
 */
let ready = false
const listeners = new Set<() => void>()

export function markNetworkDashboardReady() {
  if (ready) return
  ready = true
  for (const listener of listeners) listener()
}

export function isNetworkDashboardReady() {
  return ready
}

export function onNetworkDashboardReady(listener: () => void): () => void {
  if (ready) {
    listener()
    return () => undefined
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Dashboard hook: reports ready once `loaded` turns true. */
export function useReportDashboardReady(loaded: boolean) {
  useEffect(() => {
    if (loaded) markNetworkDashboardReady()
  }, [loaded])
}
