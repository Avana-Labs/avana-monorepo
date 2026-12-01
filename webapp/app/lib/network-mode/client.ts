"use client"

import { isNetworkModeDeployed } from "./modes"

import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from "react"
import {
  isNetworkModeRolloutEnabled,
  NETWORK_MODE_COOKIE,
  NETWORK_MODE_STORAGE_KEY,
  parseNetworkMode,
  type NetworkModeId,
} from "./modes"

/** Destination of a switch in progress, kept across the navigation to its Dashboard. */
export { PENDING_SWITCH_KEY } from "./modes"
import { PENDING_SWITCH_KEY } from "./modes"

const NetworkModeContext = createContext<NetworkModeId | null>(null)

/** Provides the server-rendered mode; the head bootstrap keeps it equal to the tab's mode. */
export function NetworkModeProvider({ mode, children }: { mode: NetworkModeId | null; children: ReactNode }) {
  return createElement(NetworkModeContext.Provider, { value: mode }, children)
}

/** This page's mode, or null with the rollout flag off. Constant for the page's life: switches navigate. */
export function useNetworkMode(): NetworkModeId | null {
  return useContext(NetworkModeContext)
}

export function useIsSandbox(): boolean {
  return useNetworkMode() === "sandbox"
}

/** The page's mode outside React (module-level clients, adapters). Null on the server or with the flag off. */
export function currentNetworkMode(): NetworkModeId | null {
  if (!isNetworkModeRolloutEnabled() || typeof document === "undefined") return null
  return parseNetworkMode(document.documentElement.getAttribute("data-network-mode"))
}

export function isSandboxPage(): boolean {
  return currentNetworkMode() === "sandbox"
}

export type PendingSwitch = { target: NetworkModeId; from: NetworkModeId | null; startedAt: number }

export function readPendingSwitch(): PendingSwitch | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_SWITCH_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as PendingSwitch
    return parseNetworkMode(value.target) ? value : null
  } catch {
    return null
  }
}

export function clearPendingSwitch() {
  try {
    window.sessionStorage.removeItem(PENDING_SWITCH_KEY)
  } catch {
    // Storage blocked: nothing was kept.
  }
  notify()
}

const listeners = new Set<() => void>()
let switching: NetworkModeId | null = null
function notify() {
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The destination while a switch started on this page is leaving it, else null. */
export function useSwitchInFlight(): NetworkModeId | null {
  return useSyncExternalStore(
    subscribe,
    () => switching,
    () => null,
  )
}

/**
 * The one switch handler (desktop Preferences and the mobile menu). Saves the tab's mode, mirrors
 * it into the session cookie for server renders, and opens the destination's Dashboard with a full
 * navigation: unsubmitted reviews and quotes (page memory only) are dropped, and every cache, client
 * and market read is rebuilt for the new mode. Submitted transactions keep tracking on their own chain (their intents
 * are server records keyed by chain id). Repeated picks while a switch is leaving are ignored.
 */
export function switchNetworkMode(target: NetworkModeId) {
  if (typeof window === "undefined" || switching) return
  const from = currentNetworkMode()
  if (from === target) return
  switching = target
  notify()
  try {
    window.sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, target)
    const pending: PendingSwitch = { target, from, startedAt: Date.now() }
    window.sessionStorage.setItem(PENDING_SWITCH_KEY, JSON.stringify(pending))
  } catch {
    // Storage blocked: the cookie below still carries the mode for this navigation.
  }
  document.cookie = `${NETWORK_MODE_COOKIE}=${target}; path=/; SameSite=Lax`
  // Let the overlay paint its first frame before the page unloads.
  window.requestAnimationFrame(() => window.location.assign("/dashboard"))
}

/** Retry of a failed switch: the same destination, from scratch. */
export function retryNetworkSwitch() {
  window.location.assign("/dashboard")
}

/**
 * True when this tab's network mode has no deployment in this build: its reads never answer, so
 * screens show their empty state at once instead of waiting.
 */
export function useNetworkModeUndeployed(): boolean {
  const mode = useNetworkMode()
  return mode !== null && !isNetworkModeDeployed(mode)
}
