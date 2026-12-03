"use client"

import { Circle, Coins, ShieldCheck, Target, Umbrella, Unlock } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"

const cards = [
  {
    title: "Hub + reserve coverage",
    body: "Stake protects a configured Hub asset against eligible deficits from the approved borrowing Spokes.",
    icon: ShieldCheck,
  },
  {
    title: "Offset pays first",
    body: "The Avana Deficits Offset pays first. Umbrella stake absorbs eligible losses remaining above the offset.",
    icon: Umbrella,
  },
  {
    title: "Staking target",
    body: "The configured target helps determine reward emissions. It does not gate borrowing or guarantee that a loss will be fully covered.",
    icon: Target,
  },
  {
    title: "Dynamic rewards",
    body: "Reward APR changes with emissions and total stake. Claimable rewards are read directly from the reward controller.",
    icon: Coins,
  },
  {
    title: "Cooldown",
    body: "Start cooldown before withdrawing. Stake continues to earn rewards and remains slashable during cooldown.",
    icon: Circle,
  },
  {
    title: "Withdrawal window",
    body: "Withdraw during the configured window after cooldown finishes. Restart cooldown if the window expires.",
    icon: Unlock,
  },
]

/** "Learn Umbrella": the same explainer grid as Portfolio's "Learn Avana" (`app/portfolio-2/learn-section.tsx`). */
export function UmbrellaLearn() {
  const { t } = useTranslation()
  return (
    <section className="min-w-0">
      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
          {t("Learn Umbrella")}
        </h2>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <article key={card.title} className="bg-card px-4 py-4">
            <card.icon className="h-6 w-6 text-brand" strokeWidth={1.75} />
            <h3 className="mt-4 text-[18px] font-normal tracking-[-0.01em]">{t(card.title)}</h3>
            <p className="mt-2 text-[14px] leading-6 text-muted-foreground">{t(card.body)}</p>
          </article>
        ))}
      </div>
    </section>
  )
}
