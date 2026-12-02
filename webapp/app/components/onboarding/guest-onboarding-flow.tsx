"use client"

import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { TESTNET_INVITE_MODE, useTryRealTestnet } from "@/app/lib/network-mode/try-testnet"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { TestnetWelcome } from "./testnet-welcome"

/**
 * The testnet's one onboarding page before a wallet is signed in. Its button opens the wallet's connect and sign-in,
 * and the click carries through: once signed in, the wallet enters the testnet without a second click
 * (`OnboardingFlow`). Opened in Sandbox (the /onboarding address), the page is Ethereum Sepolia's and the button
 * switches the tab there first.
 */
export function GuestOnboardingFlow() {
  const mode = useNetworkMode()
  const getStarted = useGetStarted()
  const tryRealTestnet = useTryRealTestnet()
  const fromSandbox = mode === "sandbox" && tryRealTestnet !== null

  return (
    <div data-onboarding-step="connect" data-testid="onboarding-canvas">
      <TestnetWelcome
        mode={fromSandbox ? TESTNET_INVITE_MODE : mode}
        onEnter={() => {
          markEnterTestnetIntent()
          if (fromSandbox) tryRealTestnet()
          else getStarted()
        }}
      />
    </div>
  )
}
