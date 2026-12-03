"use client"

import { useSyncExternalStore } from "react"
import { enabledChainKeys, defaultChainKey, type ChainKey } from "@/app/lib/chains"
import { currentNetworkMode, onNetworkModeChange } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"

/**
 * The chain picked in the Network preference (header Preferences, mobile menu): the chain actions run on and the
 * wallet is asked to switch to. Ethereum by default; remembered per browser.
 */

const STORAGE_KEY = "avana.network"
const listeners = new Set<() => void>()
let current: ChainKey | null = null

function stored(): ChainKey | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return enabledChainKeys().find((key) => key === value) ?? null
  } catch {
    return null
  }
}

/** With network modes on, a chain mode decides the chain view (Sandbox keeps the default view). */
function modeChainKey(): ChainKey | null {
  const mode = currentNetworkMode()
  const key = mode ? networkModeFor(mode).chainKey : undefined
  return key && enabledChainKeys().includes(key) ? key : null
}

export function activeChainKey(): ChainKey {
  const fromMode = modeChainKey()
  if (fromMode) return fromMode
  if (current && enabledChainKeys().includes(current)) return current
  current = (typeof window !== "undefined" ? stored() : null) ?? defaultChainKey()
  return current
}

export function setActiveChainKey(key: ChainKey) {
  if (!enabledChainKeys().includes(key)) return
  current = key
  try {
    window.localStorage.setItem(STORAGE_KEY, key)
  } catch {
    // Not remembered in this browser; the choice still holds for this visit.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // A network switch lands in place: a chain mode's chain view changes with it.
  const offMode = onNetworkModeChange(listener)
  return () => {
    listeners.delete(listener)
    offMode()
  }
}

export function useActiveChainKey(): ChainKey {
  return useSyncExternalStore(subscribe, activeChainKey, defaultChainKey)
}
