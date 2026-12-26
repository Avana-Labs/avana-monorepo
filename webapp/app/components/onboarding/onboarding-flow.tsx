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

const STARTED_STEPS = new Set<OnboardingGateState["onboardingStep"]>(["analyzing", "claimPending"])

/** A setup that ran but did not finish: Retry runs every step again. */
const SETUP_NOT_FINISHED = "Your wallet's setup did not finish. Retry to run it again."

/** The faucet failed: Retry asks it again (it sends only what it has not sent yet). */
const GRANT_FAILED: SetupFailure = { reason: "Test funds could not be sent.", signIn: false }

const SOME_FUNDS_MISSING = "Some of your test funds did not arrive."

/** Where the grant this card asked for stands: "funding" while it is sent, then the faucet's answer; "partial" when the gas and tokens arrived and some LPs did not, which stops nobody from entering. */
type GrantPhase = Exclude<TestnetFunding["status"], "idle"> | "partial"

type QuestionStep = "personalize" | "dexSources" | "answered"

/** How long the card waits to learn whether the wallet answered before; after it, the questions show without the answer. */
export const SAVED_ANSWERS_WAIT_MS = 1_500

/** The longest the funding screen holds the user: past it the questions show while the funds keep arriving. */
export const SETUP_SCREEN_MAX_MS = 7_000

/** The longest "Almost there…" turns after the questions: past it the card says the setup did not finish, and Try again runs it again. */
export const FINISHING_MAX_MS = 60_000

/** How long the done screen shows before the app opens by itself: the logo unfolds once (2.4 s) and rests a moment. */
export const ENTER_APP_AFTER_MS = 3_000

const AFTER_ONBOARDING = "/portfolio"

/** Why the setup failed, in the user's words: the server's coded reason when it gave one (an expired sign-in asks to sign in again rather than retry), else the error's own message. */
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

/** The signed-in wallet's onboarding: one card (`TestnetWelcome`) and one click. */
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
  const [grant, setGrant] = useState<GrantPhase | null>(null)
  // The faucet's lines that failed (an LP line on a busy RPC): their rows stay unchecked until Try again re-runs them.
  const [missing, setMissing] = useState<readonly string[]>([])
  const [grantFailure, setGrantFailure] = useState<SetupFailure>(GRANT_FAILED)
  const [analyzed, setAnalyzed] = useState(false)
  const [setupWaitOver, setSetupWaitOver] = useState(false)
  const running = useRef(false)
  // Each click's run: one given up on (the faucet never answered) no longer clears the next one's state.
  const runId = useRef(0)
  const [finishTimedOut, setFinishTimedOut] = useState(false)
  const step = state?.onboardingStep ?? "wallet"
  const entered = grant !== null
  const profile = useTabRead(api.wallet.profiles.getMine, wallet && entered ? {} : "skip") as
    { preferences?: WalletPreferences } | null | undefined
  const [question, setQuestion] = useState<QuestionStep | null>(null)
  const [answers, setAnswers] = useState<LpGreeting>({})
  const holdings = useGrantHoldings(entered ? wallet : null)
  const lines = useGrantLines()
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
    const run = ++runId.current
    setBusy(true)
    setFailure(null)
    setFinishTimedOut(false)
    const granted = fund(wallet)
    try {
      // Every click runs the whole setup again (services/convex records the entry only after the wallet check). Each step is safe to repeat, so a step read before a reload or a reset never makes Retry fail the same way again.
      await beginAnalysis({ wallet })
      await completeAnalysis({ wallet })
      setAnalyzed(true)
      // The wallet is marked done only once the faucet funded it: a done wallet skips this page for good, so an unfunded one would never see it again.
      const landed = new Promise<"landed">((resolve) => {
        landedResolve.current = () => resolve("landed")
        if (landedNow.current) resolve("landed")
      })
      const first = await Promise.race([granted, landed])
      landedResolve.current = null
      if (first !== "funded" && first !== "partial" && first !== "landed" && !landedNow.current) return
      await finish(wallet)
    } catch (error) {
      if (run === runId.current) setFailure(setupFailure(error))
    } finally {
      if (run === runId.current) {
        running.current = false
        setBusy(false)
      }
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

  // The funding screen moves on by itself: the questions never wait for the funds.
  useEffect(() => {
    if (!entered || setupWaitOver) return
    const timer = window.setTimeout(() => setSetupWaitOver(true), SETUP_SCREEN_MAX_MS)
    return () => window.clearTimeout(timer)
  }, [entered, setupWaitOver])

  const sending = grant === "funding"
  const setupDone = setupFinished || step === "done"
  useEffect(() => {
    if (!wallet || !tokensLanded || grant !== "failed" || setupDone || busy || failure || running.current) return
    running.current = true
    void finish(wallet)
      .catch((error: unknown) => setFailure(setupFailure(error)))
      .finally(() => {
        running.current = false
      })
  }, [busy, failure, finish, grant, setupDone, tokensLanded, wallet])
  // The whole grant answered, or only LPs left that the faucet keeps sending in the background.
  const fundsIn =
    grant === "funded" ||
    grant === "partial" ||
    (funding.status === "funding" && Boolean(funding.partial)) ||
    (grant === "failed" ? tokensLanded : holdsWholeGrant(holdings))
  const questionsOpen = entered && analyzed && grant !== "unavailable" && (tokensLanded || fundsIn || setupWaitOver)
  const ready = entered && setupDone && fundsIn
  const shownFailure = failure ?? (grant === "failed" && !ready ? grantFailure : null)

  // While the funds arrive: the questions, unless the wallet answered them before (a saved name or DEX).
  const saved = profile?.preferences
  const answeredBefore = Boolean(saved?.name || (saved?.dexSources && saved.dexSources.length > 0))
  // The questions showed before the read answered: a late "answered before" still ends them, until the user starts.
  const askedUnread = useRef(false)
  useEffect(() => {
    if (!questionsOpen) return
    if (question === "personalize" && askedUnread.current && profile !== undefined) {
      askedUnread.current = false
      if (answeredBefore) setQuestion("answered")
      return
    }
    if (question !== null) return
    if (profile !== undefined) {
      setQuestion(answeredBefore ? "answered" : "personalize")
      return
    }
    const timer = window.setTimeout(() => {
      askedUnread.current = true
      setQuestion("personalize")
    }, SAVED_ANSWERS_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [answeredBefore, questionsOpen, profile, question])
  const asking = questionsOpen && (question === "personalize" || question === "dexSources")

  const finished = ready && question === "answered"
  // Every question answered while the funds are still on their way: the logo turns until they are in, for a minute at most.
  const finishing = entered && question === "answered" && !ready
  useEffect(() => {
    if (!finishing || failure || finishTimedOut) return
    const timer = window.setTimeout(() => {
      // The run waiting on the faucet is let go, so Try again starts a new one.
      runId.current += 1
      running.current = false
      setBusy(false)
      setFinishTimedOut(true)
    }, FINISHING_MAX_MS)
    return () => window.clearTimeout(timer)
  }, [failure, finishTimedOut, finishing])
  const timedOutFailure = finishing && finishTimedOut ? { reason: SETUP_NOT_FINISHED, signIn: false } : null
  const greetingName = answers.name ?? saved?.name
  const greetingDexSources = answers.dexSources ?? saved?.dexSources
  const greeting = useMemo(() => ({ name: greetingName, dexSources: greetingDexSources }), [greetingDexSources, greetingName])
  const opening = useRef({ router, greeting })
  useEffect(() => {
    opening.current = { router, greeting }
  }, [greeting, router])
  useEffect(() => {
    if (questionsOpen) opening.current.router.prefetch(AFTER_ONBOARDING)
  }, [questionsOpen])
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
        busy={busy || (sending && !ready)}
        failure={shownFailure ?? timedOutFailure}
        onSignIn={() => {
          // Signed in again, the wallet enters without a second click.
          markEnterTestnetIntent()
          getStarted()
        }}
        progress={entered ? grantRows(holdings, sending, missingRows(missing)) : null}
        complete={finished}
        finishing={finishing}
        question={
          !asking ? undefined : question === "personalize" ? {
            title: t(PERSONALIZE_TITLE),
            card: (
              <PersonalizeStep
                key="personalize"
                existing={{ name: answers.name ?? saved?.name }}
                onStart={() => {
                  askedUnread.current = false
                }}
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
