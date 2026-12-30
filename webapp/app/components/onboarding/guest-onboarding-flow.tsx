"use client"

import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useSiweSigning } from "@/app/lib/siwe/signing-state"
import { OnboardingFrame, TestnetWelcome } from "./testnet-welcome"

/** The testnet's onboarding card before a wallet is signed in. */
export function GuestOnboardingFlow() {
  const mode = useNetworkMode()
  const getStarted = useGetStarted()
  const signing = useSiweSigning()
  return (
    <div className="w-full" data-onboarding-step="connect" data-testid="onboarding-canvas">
      <TestnetWelcome
        mode={mode}
        signing={signing}
        enterLabel="Get Started"
        onEnter={() => {
          markEnterTestnetIntent()
          getStarted()
        }}
      />
    </div>
  )
}

export function GuestOnboardingPage() {
  return (
    <main className="bg-background">
      <OnboardingFrame>
        <GuestOnboardingFlow />
      </OnboardingFrame>
    </main>
  )
}
