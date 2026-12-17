"use client"

import dynamic from "next/dynamic"
import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useLiveSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { networkSwitchState, useNetworkMode, useNetworkSwitch } from "@/app/lib/network-mode/client"
import { takePageBeforeOnboarding } from "@/app/lib/network-mode/onboarding-after-switch"
import { testnetInviteMode } from "@/app/lib/network-mode/try-testnet"
import { useSwitchNetworkMode } from "@/app/lib/network-mode/use-switch-network-mode"
import { GuestOnboardingFlow } from "@/app/components/onboarding/guest-onboarding-flow"
import {
  OnboardingCard,
  OnboardingFrame,
  TestnetWelcomeSkeleton,
} from "@/app/components/onboarding/testnet-welcome"

const OnboardingPageConnected = dynamic(
  () => import("./onboarding-page-connected").then((mod) => mod.OnboardingPageConnected),
  // The card's outline holds its place while the signed-in part loads, so the page never flashes empty.
  { ssr: false, loading: () => <TestnetWelcomeSkeleton /> },
)

/**
 * /onboarding is the real testnet's page. Opened in Sandbox, it switches this tab in place to the chain mode this
 * build deploys (`testnetInviteMode`: Ethereum Sepolia; Anvil only in a developer build on the local chain), with the
 * switch the Sandbox notice's "Try the real testnet" makes; the page mounts again on that network and shows the
 * welcome there, so it never shows under the Sandbox header. Where the switch cannot happen (a build that deploys no chain mode, or a visitor who went back to
 * Sandbox), it sends the visitor home. It never picks a mode without a deployment, whose market pages 404 (R7).
 *
 * It switches without opening the wallet's connect (as the notice's link does): the welcome's own button connects.
 */
function SwitchToTestnet() {
  const router = useRouter()
  const { switchTo } = useSwitchNetworkMode()
  // Read so the effect runs again when a switch starts, lands or is abandoned.
  const pending = useNetworkSwitch()
  const asked = useRef(false)
  const leaveTo = useRef<string | null>(null)

  useEffect(() => {
    // The store, not `pending`: a switch this effect started is already in it when the effect runs again.
    const switching = networkSwitchState()
    // On its way to a chain: this page mounts again on that network when the switch lands.
    if (switching && switching.target !== "sandbox") return
    const target = testnetInviteMode()
    if (!switching && !asked.current && target) {
      asked.current = true
      switchTo(target)
      return
    }
    // Back to the page the Sepolia switch left (it went home from /lend, #3).
    // Read once: the effect can run again before the page leaves.
    leaveTo.current ??= takePageBeforeOnboarding()
    router.replace(leaveTo.current)
  }, [pending, router, switchTo])

  return <TestnetWelcomeSkeleton />
}

export function OnboardingPageClient() {
  const { t } = useTranslation()
  const token = useLiveSiweToken()
  const sandbox = useNetworkMode() === "sandbox"

  return (
    <main className="bg-background">
      <OnboardingFrame>
        {sandbox ? (
          <SwitchToTestnet />
        ) : !hasConvexClient ? (
          <OnboardingCard>
            <p className="text-center text-[14px] leading-6 text-muted-foreground">
              {t("Onboarding requires a Convex connection. Set")} <code>NEXT_PUBLIC_CONVEX_URL</code>{" "}
              {t("to continue.")}
            </p>
          </OnboardingCard>
        ) : token ? (
          <OnboardingPageConnected wallet={token.wallet} />
        ) : (
          <GuestOnboardingFlow />
        )}
      </OnboardingFrame>
    </main>
  )
}
