"use client"

import { useEffect, useRef, useState } from "react"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useOptionalWalletGate } from "@/app/lib/web3/wallet-gate"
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
  // "Connecting…" from the click while the wallet modal opens and stays open, as the header's button says; closing the
  // modal brings "Connect wallet" back. The SDK's first load takes about a second before the modal shows.
  const modalOpen = Boolean(useOptionalWalletGate()?.modalOpen)
  const [asked, setAsked] = useState(false)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (modalOpen) wasOpen.current = true
    else if (wasOpen.current) {
      wasOpen.current = false
      setAsked(false)
    }
  }, [modalOpen])
  // A modal that never shows (the SDK failed to load) gives the button back.
  useEffect(() => {
    if (!asked || modalOpen) return
    const timer = window.setTimeout(() => setAsked(false), 8_000)
    return () => window.clearTimeout(timer)
  }, [asked, modalOpen])

  return (
    <div className="w-full" data-onboarding-step="connect" data-testid="onboarding-canvas">
      <TestnetWelcome
        mode={mode}
        signing={signing}
        connecting={asked || modalOpen}
        // The guest's click connects first: one label for that step everywhere (Fable, 22 Dec).
        enterLabel="Connect wallet"
        onEnter={() => {
          markEnterTestnetIntent()
          setAsked(true)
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
