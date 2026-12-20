"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import { trackEvent } from "@/app/lib/analytics/track-event"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { consumeEnterTestnetIntent, markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { grantRows, holdsWholeGrant, missingRows } from "@/app/lib/onboarding/grant-progress"
import { fundTestnetWallet, type TestnetFunding } from "@/app/lib/onboarding/testnet-funding"
import { useGrantHoldings } from "@/app/lib/onboarding/use-grant-holdings"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { OnboardingCard, TestnetWelcome, type SetupFailure } from "./testnet-welcome"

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

/** The onboarding page's error and offline states, in the onboarding card. */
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
    <OnboardingCard>
      <h1 className="text-[22px] font-medium leading-tight tracking-[-0.01em] text-foreground md:text-[24px]">
        {t(headlineMuted)}
      </h1>
      <p className="mt-1.5 text-[15px] leading-6 text-foreground">{t(headlineActive)}</p>
      <p className="mt-1 text-[14px] leading-5 text-muted-foreground">{t(note)}</p>
      <button className={primaryCtaClass({ className: "mt-5" })} onClick={onRetry} type="button">
        {t("Retry")}
      </button>
    </OnboardingCard>
  )
}

/** Steps a click on "Enter the testnet" had started before the page was reloaded. */
const STARTED_STEPS = new Set<OnboardingGateState["onboardingStep"]>(["analyzing", "claimPending"])

/** A setup that ran but did not finish: Retry runs every step again. */
const SETUP_NOT_FINISHED = "Your wallet's setup did not finish. Retry to run it again."

/** The faucet failed: Retry asks it again (it sends only what it has not sent yet). */
const GRANT_FAILED: SetupFailure = { reason: "Test funds could not be sent.", signIn: false }

/** Where the grant this card asked for stands: "funding" while it is sent, then the faucet's answer. */
type GrantPhase = Exclude<TestnetFunding["status"], "idle">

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
 * The signed-in wallet's onboarding: one card (`TestnetWelcome`) and one click. The click asks the faucet for the
 * wallet's test funds and finishes the wallet's setup in services/convex, which opens the app. The card then follows
 * the funds into the wallet, from the wallet's own balances, and offers Start once they are in. A wallet that clicked
 * before signing in enters as soon as it is signed in.
 */
export function OnboardingFlow({ wallet, state }: { wallet: string | null; state: OnboardingGateState | null }) {
  const mode = useNetworkMode()
  const beginAnalysis = useMutation(api.onboarding.beginAnalysis)
  const completeAnalysis = useMutation(api.onboarding.startAnalysis)
  const finishSetup = useMutation(api.onboarding.claim)
  const getStarted = useGetStarted()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<SetupFailure | null>(null)
  const [setupFinished, setSetupFinished] = useState(false)
  // Null until the click: the rows only list the grant, and the wallet's balances are not read.
  const [grant, setGrant] = useState<GrantPhase | null>(null)
  // The faucet's lines that failed (an LP line on a busy RPC): their rows stay unchecked until Try again re-runs them.
  const [missing, setMissing] = useState<readonly string[]>([])
  const running = useRef(false)
  const step = state?.onboardingStep ?? "wallet"
  const entered = grant !== null
  const holdings = useGrantHoldings(entered ? wallet : null)
  // Gas and tokens are in: the user may enter while the LP positions finish in the background (Sepolia run S1).
  const tokensLanded = Boolean(holdings?.gas && holdings?.tokens)
  const landedResolve = useRef<(() => void) | null>(null)
  const landedNow = useRef(false)
  useEffect(() => {
    landedNow.current = tokensLanded
    if (tokensLanded) landedResolve.current?.()
  }, [tokensLanded])

  const enter = useCallback(async () => {
    if (!wallet || running.current) return
    running.current = true
    setBusy(true)
    setFailure(null)
    setGrant("funding")
    // The grant runs beside the setup's first steps: the faucet answers for the session's wallet and is safe to repeat.
    // The rows follow the wallet's balances.
    setMissing([])
    const granted = fundTestnetWallet(wallet).then(
      (outcome): GrantPhase => {
        setMissing(outcome.status === "failed" ? (outcome.lines ?? []) : [])
        return outcome.status === "idle" ? "failed" : outcome.status
      },
      (): GrantPhase => "failed",
    )
    void granted.then(setGrant)
    try {
      // Every click runs the whole setup again (services/convex records the entry only after the wallet check). Each
      // step is safe to repeat, so a step read before a reload or a reset never makes Retry fail the same way again.
      await beginAnalysis({ wallet })
      await completeAnalysis({ wallet })
      // The wallet is marked done only once the faucet funded it: a done wallet skips this page for good, so an
      // unfunded one would never see it again. The button says why it stopped.
      // The faucet's answer or the gas and tokens landing, whichever comes first: the LP positions keep arriving
      // behind the site-wide funding toast.
      const landed = new Promise<"landed">((resolve) => {
        landedResolve.current = () => resolve("landed")
        if (landedNow.current) resolve("landed")
      })
      const first = await Promise.race([granted, landed])
      landedResolve.current = null
      if (first !== "funded" && first !== "landed") return
      const result = (await finishSetup({ wallet, useExistingFunds: true, network: mode ?? undefined })) as { status?: string } | null
      if (result?.status !== "done") {
        setFailure({ reason: SETUP_NOT_FINISHED, signIn: false })
        return
      }
      setSetupFinished(true)
      trackEvent("onboarding_completed")
    } catch (error) {
      setFailure(setupFailure(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [beginAnalysis, completeAnalysis, finishSetup, mode, wallet])

  // Enter at once after sign-in when the click was made before it, or when a reload interrupted a started click.
  const autoEntered = useRef(false)
  useEffect(() => {
    if (!wallet || autoEntered.current || step === "done") return
    const intended = consumeEnterTestnetIntent()
    if (!intended && !STARTED_STEPS.has(step)) return
    autoEntered.current = true
    void enter()
  }, [enter, step, wallet])

  const sending = grant === "funding"
  const setupDone = setupFinished || step === "done"
  // Start once the setup is done and the funds are in the wallet, or the faucet has answered that it sent them (a row
  // it could not fill stays unchecked).
  const complete =
    entered && setupDone && (tokensLanded || (grant !== "failed" && (holdsWholeGrant(holdings) || grant === "funded")))
  const shownFailure = failure ?? (grant === "failed" && !complete ? GRANT_FAILED : null)

  return (
    <div className="w-full" data-onboarding-step={step} data-testid="onboarding-canvas">
      <TestnetWelcome
        mode={mode}
        onEnter={() => void enter()}
        busy={busy || (sending && !complete)}
        failure={shownFailure}
        onSignIn={() => {
          // Signed in again, the wallet enters without a second click.
          markEnterTestnetIntent()
          getStarted()
        }}
        progress={entered ? grantRows(holdings, sending, missingRows(missing)) : null}
        complete={complete}
        noFaucet={grant === "unavailable"}
      />
    </div>
  )
}
