"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import { trackEvent } from "@/app/lib/analytics/track-event"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { consumeEnterTestnetIntent, markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { fundTestnetWallet } from "@/app/lib/onboarding/testnet-funding"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { TestnetWelcome, type SetupFailure } from "./testnet-welcome"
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
  /** How many wallets entered: a counter, never a limit (every wallet can enter). */
  economy: { userCount: number; perUserTargetUsd: number }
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

/** A setup that ran but did not finish: Retry runs every step again. */
const SETUP_NOT_FINISHED = "Your wallet's setup did not finish. Retry to run it again."

/**
 * Why the setup failed, in the user's words: the server's coded reason when it gave one (an expired sign-in asks to sign
 * in again rather than retry), else the error's own message.
 */
export function setupFailure(error: unknown): SetupFailure {
  const data = (error as { data?: unknown } | null | undefined)?.data
  const code = data && typeof data === "object" ? (data as { code?: unknown }).code : undefined
  const text = [typeof code === "string" ? code : "", error instanceof Error ? error.message : ""].join(" ")
  if (/\b(SETUP_INCOMPLETE|NO_PROFILE)\b/.test(text)) return { reason: SETUP_NOT_FINISHED, signIn: false }
  return {
    reason: actionErrorMessage(error, "Something went wrong."),
    signIn: /\b(UNAUTHENTICATED|WALLET_MISMATCH)\b/.test(text),
  }
}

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
  const getStarted = useGetStarted()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<SetupFailure | null>(null)
  const running = useRef(false)
  const step = state?.onboardingStep ?? "wallet"

  const enter = useCallback(async () => {
    if (!wallet || running.current) return
    running.current = true
    setBusy(true)
    setFailure(null)
    // The grant does not wait for the setup: the faucet answers for the session's wallet and is safe to repeat.
    void fundTestnetWallet(wallet)
    try {
      // Every click runs the whole setup again (services/convex records the entry only after the wallet check). Each
      // step is safe to repeat, so a step read before a reload or a reset never makes Retry fail the same way again.
      await beginAnalysis({ wallet })
      await completeAnalysis({ wallet })
      const result = (await finishSetup({ wallet, useExistingFunds: true })) as { status?: string } | null
      if (result?.status !== "done") {
        setFailure({ reason: SETUP_NOT_FINISHED, signIn: false })
        return
      }
      trackEvent("onboarding_completed")
    } catch (error) {
      setFailure(setupFailure(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [beginAnalysis, completeAnalysis, finishSetup, wallet])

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
      <TestnetWelcome
        mode={mode}
        onEnter={() => void enter()}
        busy={busy}
        failure={failure}
        onSignIn={() => {
          // Signed in again, the wallet enters without a second click.
          markEnterTestnetIntent()
          getStarted()
        }}
      />
    </div>
  )
}
