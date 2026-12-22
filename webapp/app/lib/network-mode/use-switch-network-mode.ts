"use client"

import { useCallback } from "react"
import { usePathname, useRouter } from "next/navigation"
import { onboardingPath } from "@/app/lib/route-access"
import { hasSavedSandboxSession } from "@/app/lib/sandbox-mode/session-signals"
import { beginNetworkSwitch, networkSwitchState, restartNetworkSwitch, useNetworkMode } from "./client"
import { networkSwitchDestination, type NetworkModeId } from "./modes"
import { requestOnboardingAfterSwitch, takePageBeforeOnboarding } from "./onboarding-after-switch"

/**
 * Boots the tab's Sandbox engine alongside the server refresh, so its first reads find it ready, and loads the
 * Sandbox session providers, which chain-mode pages leave out of their bundle.
 */
function warmSandbox() {
  void import("@/app/lib/sandbox-mode/reads").then((reads) => reads.warmSandboxEngine())
  void import("@/app/lib/sandbox-mode/sandbox-session-providers").catch(() => undefined)
}

/** Loads the chain-mode session tree alongside the server refresh, which Sandbox pages leave out of their bundle. */
function warmChain() {
  void import("@/app/components/chain-session-tree").catch(() => undefined)
}

/**
 * The one switch handler (desktop Preferences, the mobile menu, the switch banner). A switch
 * happens in place: the tab's mode and cookie are saved, the server render is refreshed for the
 * new cookie, and the page's client tree mounts again for the new mode when it arrives (see
 * `ConditionalSiteChrome`). A page that exists only in the old mode (a market of one deployment,
 * a Sandbox receipt) opens the Dashboard instead. Unsubmitted reviews and quotes are dropped;
 * submitted transactions keep tracking on their own chain.
 */
export function useSwitchNetworkMode(): {
  switchTo: (target: NetworkModeId) => void
  retry: () => void
} {
  const router = useRouter()
  const pathname = usePathname()
  const mode = useNetworkMode()

  const switchTo = useCallback(
    (target: NetworkModeId) => {
      const funding = target === "sandbox" && !hasSavedSandboxSession()
      if (!beginNetworkSwitch(target, mode, { funding })) return
      // On a chain mode the gate opens its onboarding page once the switch lands, if the viewer has not entered it.
      requestOnboardingAfterSwitch(target === "sandbox" ? null : target)
      if (target === "sandbox") warmSandbox()
      else warmChain()
      // Back to Sandbox from the onboarding page a Sepolia switch opened: the page it opened over, not home.
      const fromOnboarding = target === "sandbox" && pathname === onboardingPath()
      const destination = networkSwitchDestination(fromOnboarding ? takePageBeforeOnboarding() : pathname, target)
      if (destination !== pathname) router.push(destination)
      // A navigation keeps the shared root layout; the refresh renders it (and the page) for the new mode.
      router.refresh()
      // The onboarding page the switch may open, fetched alongside the refresh rather than after it lands (UX9).
      if (target !== "sandbox") router.prefetch(onboardingPath())
    },
    [mode, pathname, router],
  )

  const retry = useCallback(() => {
    const pending = networkSwitchState()
    if (!pending) return
    const restart = () => {
      restartNetworkSwitch()
      router.refresh()
    }
    if (pending.target !== "sandbox") {
      warmChain()
      restart()
      return
    }
    // A failed Sandbox start is retried with a fresh engine and a fresh Sandbox client.
    void import("@/app/lib/sandbox-mode/convex-client")
      .then((client) => client.resetSandboxConvexClient())
      .finally(() => {
        warmSandbox()
        restart()
      })
  }, [router])

  return { switchTo, retry }
}
