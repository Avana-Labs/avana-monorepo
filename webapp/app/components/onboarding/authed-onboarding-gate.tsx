"use client"

import { useEffect, useState, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { onboardingPath, requiresOnboarding } from "@/app/lib/route-access"
import { clearGetStartedIntent, hasGetStartedIntent } from "@/app/lib/web3/get-started-intent"
import { trackEvent } from "@/app/lib/analytics/track-event"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { ONBOARDED_COOKIE } from "./onboarded-cookie"
import { OnboardingFlow, OnboardingUnavailable, type OnboardingGateState } from "./onboarding-flow"

type WalletOnlyState = Omit<OnboardingGateState, "economy">

export type GateVerdict = "unknown" | "done" | "blocked"

/** Per-wallet "onboarding is done" memo, as a cookie so the SERVER can read it too. */
function writeOnboardedCookie(wallet: string, done: boolean) {
  try {
    const secure = location.protocol === "https:" ? "; secure" : ""
    const maxAge = done ? 60 * 60 * 24 * 30 : 0
    document.cookie = `${ONBOARDED_COOKIE}=${done ? wallet.toLowerCase() : ""}; max-age=${maxAge}; path=/; samesite=lax${secure}`
  } catch {
    // Cookies unavailable — purely an optimisation, ignore.
  }
}

function LockedShell({ children }: { children: ReactNode }) {
  return <main className="flex flex-1 px-5 py-6 sm:px-8">{children}</main>
}

function OfflineGate() {
  return (
    <LockedShell>
      <OnboardingUnavailable
        onRetry={() => window.location.reload()}
        headlineMuted="We can't reach Avana right now."
        headlineActive="Please try again in a moment."
        note="Your session is safe. This is a temporary connection issue, not your wallet."
      />
    </LockedShell>
  )
}

function CheckerBody({
  wallet,
  optimistic,
  onVerdict,
}: {
  wallet: string
  optimistic: boolean
  onVerdict: (verdict: GateVerdict) => void
}) {
  const pathname = usePathname()
  const router = useRouter()
  const isOpenRoute = !requiresOnboarding(pathname)
  // Wallet queries throw UNAUTHENTICATED until Convex has verified the SIWE JWT, so hold the subscription (`"skip"`) instead of tripping the gate's error boundary on first render.
  const { isAuthenticated } = useConvexAuth()
  const network = useNetworkMode() ?? undefined
  const gate = useTabRead(api.onboarding.getOnboardingGateState, isAuthenticated ? { wallet, network } : "skip") as
    | (OnboardingGateState & { economy: OnboardingGateState["economy"] | null })
    | undefined
  const walletState = gate as WalletOnlyState | undefined
  const isDone = gate?.onboardingStep === "done"
  const economy = gate?.economy ?? undefined
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    if (walletState !== undefined) {
      setTimedOut(false)
      return
    }
    const timer = setTimeout(() => setTimedOut(true), 12000)
    return () => clearTimeout(timer)
  }, [walletState])

  const blockedReady = walletState !== undefined && !isDone && economy !== undefined
  const offline = walletState === undefined && timedOut && !optimistic && !isOpenRoute
  useEffect(() => {
    if (walletState === undefined) return
    writeOnboardedCookie(wallet, walletState.onboardingStep === "done")
  }, [wallet, walletState])
  useEffect(() => {
    if (isDone) onVerdict("done")
    else if (blockedReady || offline) onVerdict("blocked")
  }, [isDone, blockedReady, offline, onVerdict])

  // Signed in from a Get Started click: a wallet that still has to onboard goes to the dashboard (where the flow starts); an onboarded wallet stays on its page.
  useEffect(() => {
    if (walletState === undefined || !hasGetStartedIntent()) return
    clearGetStartedIntent()
    trackEvent("get_started_signed_in", { onboarded: isDone })
    if (!isDone && isOpenRoute) router.push(onboardingPath())
  }, [walletState, isDone, isOpenRoute, router])

  if (isDone || walletState === undefined) return offline ? <OfflineGate /> : null
  if (economy === undefined || isOpenRoute) return null
  return (
    <LockedShell>
      <OnboardingFlow wallet={wallet} state={{ ...walletState, economy }} />
    </LockedShell>
  )
}

/** Signed-in gate CHECKER: confirms with Convex that the wallet finished onboarding and tells the host (`SignedInOnboardingGate`) whether the product may stay mounted. */
export function AuthedGateChecker(props: {
  wallet: string
  optimistic: boolean
  onVerdict: (verdict: GateVerdict) => void
}) {
  return (
    <SiweConvexProvider>
      <CheckerBody {...props} />
    </SiweConvexProvider>
  )
}
