"use client"

import { memo, useMemo } from "react"
import { LearnSection as SharedLearnSection, type LearnCard } from "@/app/components/learn-section"
import { Compass, GraduationCap, Layers3, Repeat, ShieldCheck, Unlock } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"

const LEARN_CARDS: readonly LearnCard[] = [
  {
    title: "Keep your LP position",
    body: "Borrow against your LP tokens without selling or exiting. Your liquidity keeps earning trading fees while you unlock cash to use elsewhere.",
    icon: Unlock,
  },
  {
    title: "What you can borrow",
    body: "Your borrowing power is a share of your collateral's value, set by each pool's loan-to-value. A health factor shows how much room you have before liquidation.",
    icon: GraduationCap,
  },
  {
    title: "If your LP value drops",
    body: "As collateral falls, your health factor drops with it. If it reaches the limit, part of your collateral is liquidated to repay the loan — keeping a buffer protects your position.",
    icon: ShieldCheck,
  },
  {
    title: "Isolated risk",
    body: "Every pool is risk-scored on its own and kept isolated. Exposure stays contained to the market you use, so trouble in one pool doesn't cascade into your other positions.",
    icon: Layers3,
  },
  {
    title: "Repay or close anytime",
    body: "Repay part or all of your loan whenever you want, or close the position entirely. Add or withdraw collateral at any time to manage your health factor.",
    icon: Repeat,
  },
  {
    title: "Ways to use Avana",
    body: "Deposit to earn yield, borrow against LP collateral, or swap tokens in one place.",
    icon: Compass,
  },
]

export const LearnSection = memo(function LearnSection() {
  const { t } = useTranslation()
  const cards = useMemo(() => LEARN_CARDS.map((card) => ({ ...card, title: t(card.title), body: t(card.body) })), [t])
  // Set apart from the lists above it: more room and a hairline over it.
  return (
    <div className="mt-8 border-t border-border pt-8">
      <SharedLearnSection title={t("Learn Avana")} cards={cards} />
    </div>
  )
})
