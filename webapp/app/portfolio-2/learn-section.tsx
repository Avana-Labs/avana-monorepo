"use client"

import { useState } from "react"
import type { LucideIcon } from "@/app/components/icons"
import { Compass, GraduationCap, Layers3, Repeat, ShieldCheck, Unlock } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

type LearnCard = {
  title: string
  body: string
  icon: LucideIcon
}

/**
 * "Learn Avana" explainer cards — a full-card teaching layout (icon + title + body, no
 * links). Copy is drawn from the Avana
 * FAQ topics (keep your LP position, borrowing power, drawdowns, isolated risk,
 * repay/close) plus a product overview. Kept as plain (English) copy — long-form
 * teaching content; only the section heading is localized.
 */
const LEARN_CARDS: LearnCard[] = [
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
    body: "Lend to earn yield, borrow against LP collateral, or swap tokens in one place.",
    icon: Compass,
  },
]

/**
 * From sm a grid. Below sm one swipe row of compact 260px cards with a one-line body and Show more, running to the
 * screen's edges with the page's 12px gutter as its padding, so the six cards take one row instead of a long scroll.
 * The P28 sizes hold at every width.
 */
export function LearnSection() {
  const { t } = useTranslation()

  return (
    <section className="min-w-0">
      {/* A 16px medium section title, as the tabs' lists have (P28). */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className={SECTION_TITLE_CLASS}>{t("Learn Avana")}</h2>
      </div>
      <div className="-mx-3 flex snap-x snap-mandatory scroll-px-3 items-start gap-3 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:grid sm:snap-none sm:grid-cols-2 sm:items-stretch sm:overflow-visible sm:px-0 lg:grid-cols-3">
        {LEARN_CARDS.map((card) => (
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
