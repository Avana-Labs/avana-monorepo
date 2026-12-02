"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { trackEvent } from "@/app/lib/analytics/track-event"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { consumeEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { fundTestnetWallet } from "@/app/lib/onboarding/testnet-funding"
import { TestnetWelcome } from "./testnet-welcome"
import styles from "./onboarding-flow.module.css"

type BasketSlot = { tokenId: string; weight: number }
type BasketClaim = { tokenId: string; amount: number; priceUsdAtClaim: number }
type WalletPreferences = {
  theme?: string
  language?: string
  currency?: string
  showDollarAmounts?: boolean
  name?: string
  dexSources?: string[]
}

/** The wallet's onboarding record as services/convex `onboarding.getOnboardingGateState` returns it. */
export type OnboardingGateState = {
  onboardingStep:
    "wallet" | "analyzing" | "eligible" | "xPending" | "xConfirmed" | "claimPending" | "done" | "waitlisted"
  profile: {
    eligibilityTier?: number
    allocatedUsd?: number
    basketSnapshot?: BasketClaim[]
    tweetUrl?: string
    claimTxSynthetic?: string
    preferences?: WalletPreferences
  } | null
  config: {
    basket: BasketSlot[]
    tweetTemplate: string
    xHandle: string
    resourcesLinks: Array<{ label: string; href: string }>
  }
  economy: { status: "open" | "closed"; userCount: number; userCap: number; perUserTargetUsd: number }
}

const PRIMARY =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-brand px-7 text-[15px] font-semibold text-brand-foreground shadow-elev-1 transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50"

export function OnboardingUnavailable({
  onRetry,
  headlineMuted,
  headlineActive,
  note,
}: {
  onRetry: () => void
  headlineMuted: string
  headlineActive: string
  note: string
}) {
  const { t } = useTranslation()
  return (
    <div className="mx-auto w-full max-w-[938px] py-4 sm:py-8">
      <div className={styles.reveal}>
        <h1 className="max-w-[600px] text-balance text-[clamp(1.85rem,3.2vw,2.4rem)] font-medium leading-[1.14] tracking-[-0.03em]">
          <span className="text-muted-foreground">{t(headlineMuted)}</span>
          <br />
          <span className="text-foreground">{t(headlineActive)}</span>
        </h1>
        <p className="mt-6 max-w-[520px] text-[15px] leading-6 text-muted-foreground">{t(note)}</p>
        <button className={`${PRIMARY} mt-9`} onClick={onRetry} type="button">
          {t("Retry")}
        </button>
      </div>
    </div>
  )
}

/** Steps a click on "Enter the testnet" had started before the page was reloaded. */
const STARTED_STEPS = new Set<OnboardingGateState["onboardingStep"]>(["analyzing", "claimPending"])

/**
 * The signed-in wallet's onboarding: one page (`TestnetWelcome`) and one click. The click asks the faucet for the
 * wallet's test funds on every network it serves (in the background; the toast follows it), finishes the wallet's setup
 * in services/convex and so opens the app. A wallet that clicked before signing in enters as soon as it is signed in.
 */
export function OnboardingFlow({ wallet, state }: { wallet: string | null; state: OnboardingGateState | null }) {
  const mode = useNetworkMode()
  const beginAnalysis = useMutation(api.onboarding.beginAnalysis)
  const completeAnalysis = useMutation(api.onboarding.startAnalysis)
  const finishSetup = useMutation(api.onboarding.claim)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const running = useRef(false)
  const step = state?.onboardingStep ?? "wallet"

  const enter = useCallback(async () => {
    if (!wallet || running.current) return
    running.current = true
    setBusy(true)
    setFailed(false)
    // The grant does not wait for the setup: the faucet answers for the session's wallet and is safe to repeat.
    void fundTestnetWallet(wallet)
    try {
      // services/convex records the setup only from a started profile (its eligibility step first).
      if (step === "wallet") await beginAnalysis({ wallet })
      if (step === "wallet" || step === "analyzing") await completeAnalysis({ wallet })
      const result = (await finishSetup({ wallet, useExistingFunds: true })) as { status?: string } | null
      if (result?.status !== "done") throw new Error("setup not finished")
      trackEvent("onboarding_completed")
    } catch {
      setFailed(true)
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [beginAnalysis, completeAnalysis, finishSetup, step, wallet])

  // Enter at once after sign-in when the click was made before it, or when a reload interrupted a started click.
  const autoEntered = useRef(false)
  useEffect(() => {
    if (!wallet || autoEntered.current || step === "done") return
    const intended = consumeEnterTestnetIntent()
    if (!intended && !STARTED_STEPS.has(step)) return
    autoEntered.current = true
    void enter()
  }, [enter, step, wallet])

  return (
    <div data-onboarding-step={step} data-testid="onboarding-canvas">
      <TestnetWelcome mode={mode} onEnter={() => void enter()} busy={busy} failed={failed} />
    </div>
  )
}
