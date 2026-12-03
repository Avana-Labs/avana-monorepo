"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { OnboardingFlow, type OnboardingGateState } from "@/app/components/onboarding/onboarding-flow"
import { TestnetWelcomeSkeleton } from "@/app/components/onboarding/testnet-welcome"

export function OnboardingPageConnected({ wallet }: { wallet: string }) {
  const router = useRouter()
  const gate = useQuery(api.onboarding.getOnboardingGateState, { wallet }) as
    (OnboardingGateState & { economy: OnboardingGateState["economy"] | null }) | undefined
  // Whether the wallet had entered the testnet before this visit, from the first answer. One that had goes to its
  // Dashboard; one that enters here stays on the card while its funds arrive, though its step turns "done" meanwhile.
  const [enteredBefore, setEnteredBefore] = useState<boolean | null>(null)
  const firstAnswer = gate === undefined ? null : gate.onboardingStep === "done"
  if (enteredBefore === null && firstAnswer !== null) setEnteredBefore(firstAnswer)
  const leave = (enteredBefore ?? firstAnswer) === true

  useEffect(() => {
    if (leave) router.replace("/dashboard")
  }, [leave, router])
  // Don't flash the onboarding card before we know the wallet's state: an already-onboarded wallet hitting
  // /onboarding directly should go straight to the redirect, never briefly re-see onboarding while the query
  // resolves. (#42)
  if (leave) return null
  if (gate === undefined || !gate.economy) return <TestnetWelcomeSkeleton />

  return <OnboardingFlow wallet={wallet} state={{ ...gate, economy: gate.economy }} />
}
