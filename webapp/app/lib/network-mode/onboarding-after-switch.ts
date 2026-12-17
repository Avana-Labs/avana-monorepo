"use client"

import { useEffect, useSyncExternalStore } from "react"
import { usePathname, useRouter } from "next/navigation"
import { onboardingPath } from "@/app/lib/route-access"
import { isNetworkModeConnected, useNetworkMode, useNetworkSwitch } from "./client"
import type { NetworkModeId } from "./modes"

/**
 * Switching to a chain mode opens its onboarding page for a viewer who has not entered it yet: a guest, or a signed-in
 * wallet the gate finds still onboarding (Josue, 4 Dec 2026). Only the switch itself asks for it (the header switch,
 * the mobile menu, the Sandbox notice), never a page load, so a link to a Sepolia market still opens that market.
 */

/** What the onboarding gate knows about the viewer: a guest, a wallet still onboarding, one that finished, or not yet. */
export type OnboardingSwitchStatus = "guest" | "blocked" | "done" | "unknown"

let request: NetworkModeId | null = null
const listeners = new Set<() => void>()

function setRequest(next: NetworkModeId | null) {
  if (request === next) return
  request = next
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Asked by the switch: open the onboarding page once the tab is on `mode`. Null (a switch to Sandbox) drops it. */
export function requestOnboardingAfterSwitch(mode: NetworkModeId | null) {
  setRequest(mode)
}

/**
 * In the onboarding gate. Once a requested switch has landed, opens the onboarding page for a guest or a wallet still
 * onboarding and drops the request for one that finished; while the wallet's verdict is unknown it waits, so a wallet
 * that already entered never passes through onboarding. Null: this gate does not decide (the signed-in gate does).
 */
export function useOnboardingAfterSwitch(status: OnboardingSwitchStatus | null) {
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const pathname = usePathname()
  const router = useRouter()
  const requested = useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  )
  useEffect(() => {
    if (!requested || pending || mode !== requested) return
    if (status === null || status === "unknown") return
    setRequest(null)
    if (status === "done") return
    // A mode with no deployment data here shows its "coming soon" panel: no onboarding over it.
    if (!isNetworkModeConnected(requested)) return
    const path = onboardingPath()
    if (pathname === path) return
    rememberPageBeforeOnboarding(`${pathname}${typeof window === "undefined" ? "" : window.location.search}`)
    router.push(path)
  }, [mode, pathname, pending, requested, router, status])
}

const RETURN_KEY = "avana.onboarding.return.v1"

/** The page the switch left for onboarding, so a switch back to Sandbox returns there, not home (#3, 17 Dec run). */
function rememberPageBeforeOnboarding(path: string) {
  try {
    window.sessionStorage.setItem(RETURN_KEY, path)
  } catch {
    // Storage blocked: the way back is home.
  }
}

/** Where leaving onboarding goes: the page it opened over (once), or home. Never back to onboarding itself. */
export function takePageBeforeOnboarding(): string {
  try {
    const path = window.sessionStorage.getItem(RETURN_KEY)
    window.sessionStorage.removeItem(RETURN_KEY)
    if (path && path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/onboarding") && !path.startsWith(onboardingPath())) return path
  } catch {
    // Storage blocked.
  }
  return "/"
}

/** Test reset. */
export function resetOnboardingAfterSwitchForTests() {
  request = null
}
