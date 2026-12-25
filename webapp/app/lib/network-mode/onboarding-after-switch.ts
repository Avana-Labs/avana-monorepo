"use client"

import { useEffect, useSyncExternalStore } from "react"
import { usePathname, useRouter } from "next/navigation"
import { onboardingPath } from "@/app/lib/route-access"
import { getSiweSession } from "@/app/lib/siwe/auth-store"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"
import { isNetworkModeConnected, useNetworkMode, useNetworkSwitch } from "./client"
import type { NetworkModeId } from "./modes"

/** Switching to a chain mode opens its onboarding page for a viewer who has not entered it yet: a guest, or a signed-in wallet the gate finds still onboarding. */

export type OnboardingSwitchStatus = "guest" | "blocked" | "done" | "unknown"

let request: NetworkModeId | null = null
let redirecting = false
const listeners = new Set<() => void>()

function setRedirecting(next: boolean) {
  if (redirecting === next) return
  redirecting = next
  for (const listener of [...listeners]) listener()
}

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

/** True when the onboarding page was on its way: the caller opens the page it left instead, or it would still land (and, in the Sandbox, switch the tab back to the chain). */
export function cancelOnboardingRedirect(): boolean {
  const wasRedirecting = redirecting
  setRedirecting(false)
  return wasRedirecting
}

export function requestOnboardingAfterSwitch(mode: NetworkModeId | null) {
  setRequest(mode)
}

/** Once a requested switch has landed, opens the onboarding page for a guest or a wallet still onboarding and drops the request for one that finished; while the wallet's verdict is unknown it waits, so a wallet that already entered never passes through onboarding. */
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
    if (!isNetworkModeConnected(requested)) return
    const path = onboardingPath()
    if (pathname === path) return
    rememberPageBeforeOnboarding(`${pathname}${typeof window === "undefined" ? "" : window.location.search}`)
    setRedirecting(true)
    router.push(path)
    // Never hidden for good: a navigation that does not land shows the page again.
    window.setTimeout(() => setRedirecting(false), 8_000)
  }, [mode, pathname, pending, requested, router, status])
  useEffect(() => {
    if (pathname === onboardingPath()) setRedirecting(false)
  }, [pathname])
}

export function useOnboardingSwitchHold(): boolean {
  const mode = useNetworkMode()
  const requested = useSyncExternalStore(subscribe, () => request, () => null)
  const holding = useSyncExternalStore(subscribe, () => redirecting, () => false)
  if (holding) return true
  if (!requested || mode !== requested || IS_DEV_SHORTCUT_MODE || getSiweSession() != null) return false
  return isNetworkModeConnected(requested)
}

const RETURN_KEY = "avana.onboarding.return.v1"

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

export function resetOnboardingAfterSwitchForTests() {
  request = null
  redirecting = false
}
