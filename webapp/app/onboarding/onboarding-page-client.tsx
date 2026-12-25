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

/** Opened in Sandbox, it switches this tab in place to the chain mode this build deploys (`testnetInviteMode`: Ethereum Sepolia; Anvil only in a developer build on the local chain), with the switch the Sandbox notice's "Try the real testnet" makes; the page mounts again on that network and shows the welcome there, so it never shows under the Sandbox header. */
function SwitchToTestnet() {
  const router = useRouter()
  const { switchTo } = useSwitchNetworkMode()
  const pending = useNetworkSwitch()
  const asked = useRef(false)
  const leaveTo = useRef<string | null>(null)

  useEffect(() => {
    const switching = networkSwitchState()
    if (switching && switching.target !== "sandbox") return
    const target = testnetInviteMode()
    if (!switching && !asked.current && target) {
      asked.current = true
      switchTo(target)
      return
    }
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
