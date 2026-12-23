"use client"

import { useState } from "react"
import type { LucideIcon } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/** One explainer card: an icon, a short title and a body of two or three sentences, both already translated. */
export type LearnCard = {
  title: string
  body: string
  icon: LucideIcon
}

/**
 * The Learn section shared by Portfolio ("Learn Avana") and Umbrella ("Learn Umbrella"): a 16px section title over
 * explainer cards (icon, 14px title, 13px body, no links), each page passing its own title and cards. From sm a grid of
 * two columns, from lg three when the cards fill whole rows of three (Portfolio's six) and two otherwise (Umbrella's
 * four), so no card sits alone on a row. Below sm one swipe row of compact 260px cards with a one-line body and Show
 * more, running to the screen's edges with the page's 12px gutter as its padding, so the cards take one row instead of a
 * long scroll (M3). The P28 sizes hold at every width.
 */
export function LearnSection({ title, cards }: { title: string; cards: readonly LearnCard[] }) {
  return (
    <section className="min-w-0">
      {/* A 16px medium section title, as the pages' other sections have (P28). */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className={SECTION_TITLE_CLASS}>{title}</h2>
      </div>
      <div
        className={cn(
          "-mx-3 flex snap-x snap-mandatory scroll-px-3 items-start gap-3 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:grid sm:snap-none sm:grid-cols-2 sm:items-stretch sm:overflow-visible sm:px-0",
          cards.length % 3 === 0 && "lg:grid-cols-3",
        )}
      >
        {cards.map((card) => (
          <LearnCardView key={card.title} card={card} />
        ))}
      </div>
    </section>
  )
}

function LearnCardView({ card }: { card: LearnCard }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  return (
    <article className="w-[260px] shrink-0 snap-start bg-card px-4 py-4 sm:w-auto">
      <card.icon className="h-6 w-6 text-brand" strokeWidth={1.75} />
      <h3 className="mt-3 text-[14px] font-medium">{card.title}</h3>
      <p className={cn("mt-1.5 text-[13px] leading-5 text-muted-foreground sm:line-clamp-none", !expanded && "line-clamp-1")}>
        {card.body}
      </p>
      {/* Phones only: the grid shows every body whole. Its touch box is 32px tall (the line is 18px). */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="tap-area-y relative mt-1 text-[13px] text-brand [--tap-min:32px] hover:underline sm:hidden"
      >
        {expanded ? t("Show less") : t("Show more")}
      </button>
    </article>
  )
}
