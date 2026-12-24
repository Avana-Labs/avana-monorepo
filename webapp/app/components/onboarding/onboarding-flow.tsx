"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import { trackEvent } from "@/app/lib/analytics/track-event"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { consumeEnterTestnetIntent, markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { gasAndTokensLanded, grantRows, holdsWholeGrant, missingRows } from "@/app/lib/onboarding/grant-progress"
import { rememberLpGreeting, type LpGreeting } from "@/app/lib/onboarding/last-lp-line"
import { fundTestnetWallet, useGrantLines, useTestnetFunding, type TestnetFunding } from "@/app/lib/onboarding/testnet-funding"
import { useGrantHoldings } from "@/app/lib/onboarding/use-grant-holdings"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { DEX_SOURCES_TITLE, LiquiditySourceStep, PERSONALIZE_TITLE, PersonalizeStep } from "./onboarding-questions"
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
      <h1 className="text-[20px] font-medium leading-[1.2] tracking-[-0.02em] text-foreground md:text-[22px]">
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

/** The faucet answered, and some of what the wallet needs to start did not arrive. */
const SOME_FUNDS_MISSING = "Some of your test funds did not arrive."

/**
 * Where the grant this card asked for stands: "funding" while it is sent, then the faucet's answer; "partial" when the
 * gas and tokens arrived and some LPs did not, which stops nobody from entering (S7-03).
 */
type GrantPhase = Exclude<TestnetFunding["status"], "idle"> | "partial"

/**
 * The questions asked while the LP positions arrive: the wallet's name and settings, then its DEXs. Null until the
 * wallet's saved answers are known; "answered" for a wallet that answered, now or on an earlier visit.
 */
type QuestionStep = "personalize" | "dexSources" | "answered"

/** How long the card waits to learn whether the wallet answered before; after it, the questions are skipped. */
export const SAVED_ANSWERS_WAIT_MS = 4_000

/** How long the done screen shows before the app opens by itself: the logo unfolds once (2.4 s) and rests a moment. */
export const ENTER_APP_AFTER_MS = 3_000

/** Where it opens: the wallet sees its new funds. */
const AFTER_ONBOARDING = "/portfolio"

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
 * the funds into the wallet, from the faucet's lines and the wallet's own balances, and lets the wallet in once its gas
 * and tokens are there: the LPs keep arriving meanwhile, and one that fails is asked for again in the background
 * (`fundTestnetWallet`). A wallet that clicked before signing in enters as soon as it is signed in.
 *
 * While the LPs arrive, the funding screen asks the first onboarding's two questions (name, language, currency and
 * theme, then the DEXs the wallet uses) in the card where the grant's rows were; the rail above it keeps following the
 * funds. Each is saved to the wallet's preferences on Continue. A wallet that answered before goes straight to the done screen.
 *
 * The done screen opens the Portfolio by itself after a short moment, whether or not the last LPs have landed: the
 * funding toast follows them in the app.
 */
export function OnboardingFlow({ wallet, state }: { wallet: string | null; state: OnboardingGateState | null }) {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const router = useRouter()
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
  const [grantFailure, setGrantFailure] = useState<SetupFailure>(GRANT_FAILED)
  const running = useRef(false)
  const step = state?.onboardingStep ?? "wallet"
  const entered = grant !== null
  // Read from the click on: before it the card asks nothing.
  const profile = useTabRead(api.wallet.profiles.getMine, wallet && entered ? {} : "skip") as
    { preferences?: WalletPreferences } | null | undefined
  const [question, setQuestion] = useState<QuestionStep | null>(null)
  const [answers, setAnswers] = useState<LpGreeting>({})
  const holdings = useGrantHoldings(entered ? wallet : null)
  // Gas and tokens are in: the user may enter while the LP positions finish in the background (Sepolia run S1).
  // The faucet's own lines say it first; the wallet read can lag them by blocks.
  const lines = useGrantLines()
  // `partial`: they are in and what did not arrive is being sent again, which is nothing to wait for.
  const funding = useTestnetFunding()
  const tokensLanded =
    entered && (Boolean(holdings?.gas && holdings?.tokens) || gasAndTokensLanded(lines) || (funding.status === "funding" && Boolean(funding.partial)))
  const landedResolve = useRef<(() => void) | null>(null)
  const landedNow = useRef(false)
  useEffect(() => {
    landedNow.current = tokensLanded
    if (tokensLanded) landedResolve.current?.()
  }, [tokensLanded])

  /** Asks the faucet; it sends only what the wallet has not received, so asking again is safe. */
  const fund = useCallback((address: string): Promise<GrantPhase> => {
    setGrant("funding")
    setMissing([])
    const granted = fundTestnetWallet(address).then(
      (outcome): GrantPhase => {
        if (outcome.status !== "failed") return outcome.status === "idle" ? "failed" : outcome.status
        setMissing(outcome.lines ?? [])
        setGrantFailure({
          reason: outcome.reason ?? (outcome.lines ? SOME_FUNDS_MISSING : GRANT_FAILED.reason),
          signIn: Boolean(outcome.signIn),
        })
        return outcome.partial ? "partial" : "failed"
      },
      (): GrantPhase => "failed",
    )
    void granted.then(setGrant)
    return granted
  }, [])

  /** Marks the wallet entered in services/convex. */
  const finish = useCallback(
    async (address: string) => {
      const result = (await finishSetup({ wallet: address, useExistingFunds: true, network: mode ?? undefined })) as { status?: string } | null
      if (result?.status !== "done") {
        setFailure({ reason: SETUP_NOT_FINISHED, signIn: false })
        return
      }
      setSetupFinished(true)
      trackEvent("onboarding_completed")
    },
    [finishSetup, mode],
  )

  const enter = useCallback(async () => {
    if (!wallet || running.current) return
    running.current = true
    setBusy(true)
    setFailure(null)
    // The grant runs beside the setup's first steps.
    const granted = fund(wallet)
    try {
      // Every click runs the whole setup again (services/convex records the entry only after the wallet check). Each
      // step is safe to repeat, so a step read before a reload or a reset never makes Retry fail the same way again.
      await beginAnalysis({ wallet })
      await completeAnalysis({ wallet })
      // The wallet is marked done only once the faucet funded it: a done wallet skips this page for good, so an
      // unfunded one would never see it again. The card says why it stopped.
      // The faucet's answer or the gas and tokens landing, whichever comes first: the LP positions keep arriving
      // behind the site-wide funding toast.
      const landed = new Promise<"landed">((resolve) => {
        landedResolve.current = () => resolve("landed")
        if (landedNow.current) resolve("landed")
      })
      const first = await Promise.race([granted, landed])
      landedResolve.current = null
      if (first !== "funded" && first !== "partial" && first !== "landed" && !landedNow.current) return
      await finish(wallet)
    } catch (error) {
      setFailure(setupFailure(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [beginAnalysis, completeAnalysis, finish, fund, wallet])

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
  // The funds landed after the faucet's answer was lost or came too late: the wallet goes in without another click.
  useEffect(() => {
    if (!wallet || !tokensLanded || grant !== "failed" || setupDone || busy || failure || running.current) return
    running.current = true
    void finish(wallet)
      .catch((error: unknown) => setFailure(setupFailure(error)))
      .finally(() => {
        running.current = false
      })
  }, [busy, failure, finish, grant, setupDone, tokensLanded, wallet])
  // Start once the setup is done and the funds are in the wallet, or the faucet has answered that it sent them (a row
  // it could not fill stays unchecked).
  const complete =
    entered && setupDone && (tokensLanded || (grant !== "failed" && (holdsWholeGrant(holdings) || grant === "funded" || grant === "partial")))
  const shownFailure = failure ?? (grant === "failed" && !complete ? grantFailure : null)

  // Once the gas and tokens are in and the LPs are on their way: the questions, unless the wallet answered them before
  // (the first onboarding's rule: a saved name or DEX). Decided once, so saving the name never skips the second one.
  const saved = profile?.preferences
  const answeredBefore = Boolean(saved?.name || (saved?.dexSources && saved.dexSources.length > 0))
  useEffect(() => {
    if (!complete || question !== null) return
    if (profile !== undefined) {
      setQuestion(answeredBefore ? "answered" : "personalize")
      return
    }
    const timer = window.setTimeout(() => setQuestion((current) => current ?? "answered"), SAVED_ANSWERS_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [answeredBefore, complete, profile, question])
  const asking = complete && (question === "personalize" || question === "dexSources")

  // The done screen: the wallet's name and DEXs, just given or saved before, greet it on the funding toast in the app.
  const finished = complete && question === "answered"
  const greetingName = answers.name ?? saved?.name
  const greetingDexSources = answers.dexSources ?? saved?.dexSources
  const greeting = useMemo(() => ({ name: greetingName, dexSources: greetingDexSources }), [greetingDexSources, greetingName])
  // The newest router and greeting, read when the wait ends: neither restarts it.
  const opening = useRef({ router, greeting })
  useEffect(() => {
    opening.current = { router, greeting }
  }, [greeting, router])
  // The Portfolio is fetched while the questions are answered, so it is there when the logo has unfolded.
  useEffect(() => {
    if (complete) opening.current.router.prefetch(AFTER_ONBOARDING)
  }, [complete])
  useEffect(() => {
    if (!finished) return
    rememberLpGreeting(opening.current.greeting)
    const timer = window.setTimeout(() => opening.current.router.push(AFTER_ONBOARDING), ENTER_APP_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [finished])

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
        complete={finished}
        sending={sending}
        question={
          !asking ? undefined : question === "personalize" ? {
            title: t(PERSONALIZE_TITLE),
            card: (
              <PersonalizeStep
                key="personalize"
                existing={{ name: answers.name ?? saved?.name }}
                onContinue={(given) => {
                  setAnswers((current) => ({ ...current, ...given }))
                  setQuestion("dexSources")
                }}
              />
            ),
          } : {
            title: t(DEX_SOURCES_TITLE),
            card: (
              <LiquiditySourceStep
                key="dexSources"
                existing={{ dexSources: answers.dexSources ?? saved?.dexSources }}
                onBack={() => setQuestion("personalize")}
                onContinue={(given) => {
                  setAnswers((current) => ({ ...current, ...given }))
                  setQuestion("answered")
                }}
              />
            ),
          }
        }
        noFaucet={grant === "unavailable"}
      />
    </div>
  )
}
