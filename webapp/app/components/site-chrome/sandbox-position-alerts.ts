"use client"

import { useMemo, useSyncExternalStore } from "react"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_POSITION_ALERTS_KEY } from "@/app/lib/sandbox-session-key"
import {
  positionAlertsOf,
  useAppSettings,
  type AlertSettings,
  type HealthFactorAlert,
  type PositionAlert,
} from "@/app/lib/settings/app-settings"

let sandboxPositions: PositionAlert[] | undefined
let sandboxPositionsLoaded = false
const sandboxPositionListeners = new Set<() => void>()

export function getSandboxPositionAlerts(): PositionAlert[] | undefined {
  if (!sandboxPositionsLoaded && typeof window !== "undefined") {
    sandboxPositionsLoaded = true
    try {
      const raw = window.sessionStorage.getItem(SANDBOX_POSITION_ALERTS_KEY)
      sandboxPositions = positionAlertsOf(raw ? JSON.parse(raw) : undefined)
    } catch {
      sandboxPositions = undefined
    }
  }
  return sandboxPositions
}

export function setSandboxPositionAlert(key: string, below: HealthFactorAlert): void {
  const current = getSandboxPositionAlerts() ?? []
  sandboxPositions = positionAlertsOf([...current.filter((p) => p.key !== key), { key, below }])
  try {
    window.sessionStorage.setItem(SANDBOX_POSITION_ALERTS_KEY, JSON.stringify(sandboxPositions ?? []))
  } catch {
    // Storage blocked: the level still applies for the rest of this visit.
  }
  for (const listener of [...sandboxPositionListeners]) listener()
}

function subscribeSandboxPositions(listener: () => void) {
  sandboxPositionListeners.add(listener)
  return () => {
    sandboxPositionListeners.delete(listener)
  }
}

/** Test hook: forget the loaded levels so the next read goes back to sessionStorage. */
export function resetSandboxPositionAlertsForTests(): void {
  sandboxPositions = undefined
  sandboxPositionsLoaded = false
  sandboxPositionListeners.clear()
}

/** In the Sandbox the per-position levels are the Sandbox wallet's own (above), never the device Settings' `positions`. */
export function useSandboxAlertArgs(): { alerts?: AlertSettings } {
  const sandbox = useIsSandbox()
  const { alerts } = useAppSettings()
  const positions = useSyncExternalStore(subscribeSandboxPositions, getSandboxPositionAlerts, () => undefined)
  return useMemo(() => {
    if (!sandbox) return {}
    const { positions: _device, ...level } = alerts
    return { alerts: positions ? { ...level, positions } : level }
  }, [alerts, positions, sandbox])
}
