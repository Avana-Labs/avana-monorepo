"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { OnboardingFlow, type OnboardingGateState } from "@/app/components/onboarding/onboarding-flow"
import { TestnetWelcomeSkeleton } from "@/app/components/onboarding/testnet-welcome"

/** The counter a finished wallet's state leaves out: the card never shows it. */
const NO_ECONOMY: OnboardingGateState["economy"] = { userCount: 0, perUserTargetUsd: 0 }

export function OnboardingPageConnected({ wallet }: { wallet: string }) {
  // Whether a wallet had entered before is that wallet's own: another wallet signing in here starts afresh, so one
  // that had already entered goes to its Portfolio instead of keeping the first wallet's answer.
  return <OnboardingForWallet key={wallet.toLowerCase()} wallet={wallet} />
}

function OnboardingForWallet({ wallet }: { wallet: string }) {
  const router = useRouter()
  const network = useNetworkMode() ?? undefined
  const gate = useTabRead(api.onboarding.getOnboardingGateState, { wallet, network }) as
    (OnboardingGateState & { economy: OnboardingGateState["economy"] | null }) | undefined
  // Whether the wallet had entered the testnet before this visit, from the first answer. One that had goes to its
  // Portfolio; one that enters here stays on the card while its funds arrive, though its step turns "done" meanwhile.
  const [enteredBefore, setEnteredBefore] = useState<boolean | null>(null)
  const firstAnswer = gate === undefined ? null : gate.onboardingStep === "done"
  if (enteredBefore === null && firstAnswer !== null) setEnteredBefore(firstAnswer)
  const leave = (enteredBefore ?? firstAnswer) === true

  useEffect(() => {
    if (leave) router.replace("/portfolio")
  }, [leave, router])
  // Don't flash the onboarding card before we know the wallet's state: an already-onboarded wallet hitting
  // /onboarding directly should go straight to the redirect, never briefly re-see onboarding while the query
  // resolves. (#42)
  if (leave) return null
  if (gate === undefined) return <TestnetWelcomeSkeleton />

  // A wallet that enters on this visit turns "done" while its funds arrive, and a finished wallet's state carries no
  // wallet counter (services/convex stops reading it): the card stays, since it reads only the step, never the counter.
  return <OnboardingFlow wallet={wallet} state={{ ...gate, economy: gate.economy ?? NO_ECONOMY }} />
}
