"use client"

import { useSyncExternalStore } from "react"
import { SANDBOX_WALLET } from "./client"

/**
 * Who is using the sandbox. There is no sign-in and no wallet connection: every visitor
 * is the same anonymous sandbox wallet, with their own state kept in their own tab.
 */
export function useSandboxIdentity() {
  return { authedWallet: SANDBOX_WALLET, isSignedIn: true as const }
}

const noopSubscribe = () => () => {}

/** `false` on the server and first client render, then `true` (stable across remounts). */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  )
}
