"use client"

import { useState } from "react"
import { Circle, Coins, ShieldCheck, Target, Umbrella, Unlock } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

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

/**
 * "Learn Umbrella": the same explainer cards as Portfolio's "Learn Avana" (`app/portfolio-2/learn-section.tsx`). From
 * sm a grid. Below sm one swipe row of compact 260px cards with a one-line body and Show more, running to the screen's
 * edges with the page's 12px gutter as its padding, so the six cards take one row instead of a long scroll.
 */
export function UmbrellaLearn() {
  const { t } = useTranslation()
  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-center justify-between">
        <h2 className={SECTION_TITLE_CLASS}>{t("Learn Umbrella")}</h2>
      </div>
      <div className="-mx-3 flex snap-x snap-mandatory scroll-px-3 items-start gap-3 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:grid sm:snap-none sm:grid-cols-2 sm:items-stretch sm:overflow-visible sm:px-0 lg:grid-cols-3">
        {cards.map((card) => (
          <LearnCard key={card.title} card={card} />
        ))}
      </div>
    </section>
  )
}

function LearnCard({ card }: { card: (typeof cards)[number] }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  return (
    <article className="w-[260px] shrink-0 snap-start bg-card px-4 py-4 sm:w-auto">
      <card.icon className="h-6 w-6 text-brand" strokeWidth={1.75} />
      <h3 className="mt-3 text-[14px] font-medium">{t(card.title)}</h3>
      <p
        className={cn(
          "mt-1.5 text-[13px] leading-5 text-muted-foreground sm:line-clamp-none",
          !expanded && "line-clamp-1",
        )}
      >
        {t(card.body)}
      </p>
      {/* Phones only: the grid shows every body whole. */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="mt-1 text-[13px] text-brand hover:underline sm:hidden"
      >
        {expanded ? t("Show less") : t("Show more")}
      </button>
    </article>
  )
}
