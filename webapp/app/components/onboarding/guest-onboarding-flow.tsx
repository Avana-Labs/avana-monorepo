"use client"

import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/testnet-funding"
import { TestnetWelcome } from "./testnet-welcome"

/**
 * The testnet's one onboarding page before a wallet is signed in. Its button opens the wallet's connect and sign-in,
 * and the click carries through: once signed in, the wallet enters the testnet without a second click
 * (`OnboardingFlow`).
 */
export function GuestOnboardingFlow() {
  const mode = useNetworkMode()
  const getStarted = useGetStarted()

  return (
    <div data-onboarding-step="connect" data-testid="onboarding-canvas">
      <TestnetWelcome
        mode={mode}
        onEnter={() => {
          markEnterTestnetIntent()
          getStarted()
        }}
      />
    </div>
  )
}
