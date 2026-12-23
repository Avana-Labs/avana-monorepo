"use client"

import { useEffect, useSyncExternalStore } from "react"
import { usePathname, useRouter } from "next/navigation"
import { onboardingPath } from "@/app/lib/route-access"
import { getSiweSession } from "@/app/lib/siwe/auth-store"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"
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
/** The onboarding page is on its way after a switch: the new mode's page stays hidden until it lands. */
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
    setRedirecting(true)
    router.push(path)
    // Never hidden for good: a navigation that does not land shows the page again.
    window.setTimeout(() => setRedirecting(false), 8_000)
  }, [mode, pathname, pending, requested, router, status])
  useEffect(() => {
    if (pathname === onboardingPath()) setRedirecting(false)
  }, [pathname])
}

/**
 * Whether the page under the header waits for the onboarding page a switch opens, for ConditionalSiteChrome: a guest's
 * switch to a chain mode painted that mode's figures before the jump to /onboarding (23 Dec review). True from the
 * commit that lands the switch, for a guest (who is always sent to onboarding), until the onboarding page is on screen.
 */
export function useOnboardingSwitchHold(): boolean {
  const mode = useNetworkMode()
  const requested = useSyncExternalStore(subscribe, () => request, () => null)
  const holding = useSyncExternalStore(subscribe, () => redirecting, () => false)
  if (holding) return true
  if (!requested || mode !== requested || IS_DEV_SHORTCUT_MODE || getSiweSession() != null) return false
  return isNetworkModeConnected(requested)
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
  redirecting = false
}
