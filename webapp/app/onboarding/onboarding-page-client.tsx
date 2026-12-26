"use client"

import dynamic from "next/dynamic"
import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"
import { useRouter } from "next/navigation"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useLiveSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { networkSwitchState, useNetworkMode, useNetworkSwitch } from "@/app/lib/network-mode/client"
import { takePageBeforeOnboarding } from "@/app/lib/network-mode/onboarding-after-switch"
import { testnetInviteMode } from "@/app/lib/network-mode/try-testnet"
import { useSwitchNetworkMode } from "@/app/lib/network-mode/use-switch-network-mode"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { GuestOnboardingFlow } from "@/app/components/onboarding/guest-onboarding-flow"
import {
  Headline,
  ONBOARDING_PRIMARY_CLASS,
  ONBOARDING_SECONDARY_CLASS,
  OnboardingCard,
  OnboardingFrame,
  TestnetWelcomeSkeleton,
} from "@/app/components/onboarding/testnet-welcome"

const OnboardingPageConnected = dynamic(
  () => import("./onboarding-page-connected").then((mod) => mod.OnboardingPageConnected),
  // The card's outline holds its place while the signed-in part loads, so the page never flashes empty.
  { ssr: false, loading: () => <TestnetWelcomeSkeleton /> },
)

/** Opened in Sandbox, the page asks before it changes the network: onboarding is the testnet's (`testnetInviteMode`: Ethereum Sepolia; Anvil only in a developer build on the local chain), so it offers the switch the Sandbox notice's "Try the real testnet" makes, or the way back. Once switched the page mounts again on that network and shows the welcome there. */
function SwitchToTestnet() {
  const { t } = useTranslation()
  const router = useRouter()
  const { switchTo } = useSwitchNetworkMode()
  const pending = useNetworkSwitch()
  const leaveTo = useRef<string | null>(null)
  const target = testnetInviteMode()
  const switching = pending ?? networkSwitchState()
  const leaving = !target || switching?.target === "sandbox"

  useEffect(() => {
    if (!leaving) return
    leaveTo.current ??= takePageBeforeOnboarding()
    router.replace(leaveTo.current)
  }, [leaving, router])

  if (!target || leaving || (switching && switching.phase !== "failed")) return <TestnetWelcomeSkeleton />
  const network = networkModeFor(target)
  return (
    <OnboardingCard data-testid="testnet-switch-choice">
      <Headline
        title={t("Try Avana on {network}").replace("{network}", network.label)}
        line={t("Test the whole platform with risk-free test tokens, as many transactions as you like. If you have any feedback, let us know.")}
      />
      <div className="mt-7 flex flex-wrap gap-3">
        <button type="button" className={cn(ONBOARDING_PRIMARY_CLASS, "mt-0")} onClick={() => switchTo(target)}>
          {t("Switch to {chain}").replace("{chain}", network.shortLabel ?? network.label)}
        </button>
        <button
          type="button"
          className={ONBOARDING_SECONDARY_CLASS}
          onClick={() => {
            leaveTo.current ??= takePageBeforeOnboarding()
            router.replace(leaveTo.current)
          }}
        >
          {t("Use Sandbox")}
        </button>
      </div>
    </OnboardingCard>
  )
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
