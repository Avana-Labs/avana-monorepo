"use client"

import { useSyncExternalStore } from "react"

/** A disconnect asked for before the wallet SDK mounted: the account panel of a signed-in wallet can open while the header still shows the SDK-free control (`wallet-control.tsx`). */
let requested = false
const listeners = new Set<() => void>()

function emit() {
  for (const listener of [...listeners]) listener()
}

export function requestWalletDisconnect(): void {
  if (requested) return
  requested = true
  emit()
}

export function clearWalletDisconnectRequest(): void {
  if (!requested) return
  requested = false
  emit()
}

export function useWalletDisconnectRequested(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => requested,
    () => false,
  )
}
