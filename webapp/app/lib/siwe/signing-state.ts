import { useSyncExternalStore } from "react"

/**
 * Whether a sign-in signature is waiting in the wallet. The header's wallet control sets it; buttons outside the wallet
 * SDK's tree (the onboarding card, a blocked trade card) read it to say "Confirm in wallet" instead of sitting idle.
 */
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
