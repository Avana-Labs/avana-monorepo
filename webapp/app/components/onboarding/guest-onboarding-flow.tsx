"use client"

import { useEffect, useRef, useState } from "react"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useOptionalWalletGate } from "@/app/lib/web3/wallet-gate"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useSiweSigning } from "@/app/lib/siwe/signing-state"
import { OnboardingFrame, TestnetWelcome } from "./testnet-welcome"

/** The testnet's onboarding card before a wallet is signed in. */
export function GuestOnboardingFlow() {
  const mode = useNetworkMode()
  const getStarted = useGetStarted()
  const signing = useSiweSigning()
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
        enterLabel="Get Started"
        onEnter={() => {
          markEnterTestnetIntent()
          setAsked(true)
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
