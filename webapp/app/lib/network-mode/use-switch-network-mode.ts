"use client"

import { useCallback } from "react"
import { usePathname, useRouter } from "next/navigation"
import { onboardingPath } from "@/app/lib/route-access"
import { hasSavedSandboxSession } from "@/app/lib/sandbox-mode/session-signals"
import { beginNetworkSwitch, networkSwitchState, restartNetworkSwitch, useNetworkMode } from "./client"
import { networkSwitchDestination, type NetworkModeId } from "./modes"
import { cancelOnboardingRedirect, requestOnboardingAfterSwitch, takePageBeforeOnboarding } from "./onboarding-after-switch"

function warmSandbox() {
  void import("@/app/lib/sandbox-mode/reads").then((reads) => reads.warmSandboxEngine())
  void import("@/app/lib/sandbox-mode/sandbox-session-providers").catch(() => undefined)
}

function warmChain() {
  void import("@/app/components/chain-session-tree").catch(() => undefined)
}

/** A switch happens in place: the tab's mode and cookie are saved, the server render is refreshed for the new cookie, and the page's client tree mounts again for the new mode when it arrives (see `ConditionalSiteChrome`). */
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
      requestOnboardingAfterSwitch(target === "sandbox" ? null : target)
      if (target === "sandbox") warmSandbox()
      else warmChain()
      const redirecting = target === "sandbox" && cancelOnboardingRedirect()
      const fromOnboarding = target === "sandbox" && (redirecting || pathname === onboardingPath())
      const destination = networkSwitchDestination(fromOnboarding ? takePageBeforeOnboarding() : pathname, target)
      if (redirecting || destination !== pathname) router.push(destination)
      router.refresh()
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
    void import("@/app/lib/sandbox-mode/convex-client")
      .then((client) => client.resetSandboxConvexClient())
      .finally(() => {
        warmSandbox()
        restart()
      })
  }, [router])

  return { switchTo, retry }
}
