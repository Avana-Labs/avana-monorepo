"use client"

import { useSyncExternalStore } from "react"

/**
 * The connected wallet's last settled net value, by address, for the header's account button (Uniswap shows the
 * wallet's USD total there, "$22.21", in place of the address). The account panel settles the total
 * (`account-panel-data.tsx`) and records it here; the button reads it. Kept in localStorage so a reload shows it at once.
 */
const KEY = "avana.account-button.totals.v1"
const listeners = new Set<() => void>()

function stored(): Record<string, unknown> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>
  } catch {
    return {}
  }
}

export function rememberAddressTotal(address: string | null | undefined, value: number): void {
  if (!address || !Number.isFinite(value)) return
  const id = address.toLowerCase()
  const all = stored()
  if (all[id] === value) return
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...all, [id]: value }))
  } catch {
    // Storage blocked: the button keeps showing the address.
  }
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** The address's last settled total, or undefined before one has settled (the button then shows the address). */
export function useAddressTotal(address: string): number | undefined {
  return useSyncExternalStore(
    subscribe,
    () => {
      const value = stored()[address.toLowerCase()]
      return typeof value === "number" && Number.isFinite(value) ? value : undefined
    },
    () => undefined,
  )
}
