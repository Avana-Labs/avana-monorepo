"use client"

import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useSiweSigning } from "@/app/lib/siwe/signing-state"
import { OnboardingFrame, TestnetWelcome } from "./testnet-welcome"

/**
 * The testnet's onboarding card before a wallet is signed in. Its button opens the wallet's connect and sign-in, and
 * the click carries through: once signed in, the wallet enters the testnet without a second click (`OnboardingFlow`),
 * in the same card. Sandbox never shows it: /onboarding switches the tab to Ethereum Sepolia first.
 */
export function GuestOnboardingFlow() {
  const mode = useNetworkMode()
  const getStarted = useGetStarted()
  const signing = useSiweSigning()

  return (
    <div className="w-full" data-onboarding-step="connect" data-testid="onboarding-canvas">
      <TestnetWelcome
        mode={mode}
        signing={signing}
        // The guest's click connects first: one label for that step everywhere (Fable, 22 Dec).
        enterLabel="Connect wallet"
        onEnter={() => {
          markEnterTestnetIntent()
          getStarted()
        }}
      />
    </div>
  )
}

/** /onboarding's guest page, on a route a guest cannot open without a wallet (`requiresWallet`): the same frame and card. */
export function GuestOnboardingPage() {
  return (
    <main className="bg-background">
      <OnboardingFrame>
        <GuestOnboardingFlow />
      </OnboardingFrame>
    </main>
  )
}
