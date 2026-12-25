import { useSyncExternalStore } from "react"

/** Whether a sign-in signature is waiting in the wallet. */
let signing = false
const listeners = new Set<() => void>()

export function setSiweSigning(next: boolean) {
  if (signing === next) return
  signing = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useSiweSigning(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => signing,
    () => false,
  )
}
