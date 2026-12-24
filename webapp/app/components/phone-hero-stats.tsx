"use client"

import type { ReactNode } from "react"
import { STAT_CARD_CLASS, STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * The Earn, Borrow, Loop and Umbrella heroes on a phone: their three figures on one line, each under a one-word label,
 * in three equal columns with each figure centred in its own, inside the grey card Rewards' Redeemable AVA sits in
 * (Josue, 23 Dec 2026). From md (Umbrella: sm) the heroes draw their own wider layout. `card={false}` when the hero's
 * own box is the card already (Umbrella's summary).
 */
export function PhoneHeroStats({
  stats,
  testId,
  className,
  card = true,
}: {
  stats: readonly { label: string; value: ReactNode }[]
  testId: string
  className?: string
  card?: boolean
}) {
  return (
    <div className={cn("grid grid-cols-3 gap-3 md:hidden", card && STAT_CARD_CLASS, className)} data-testid={testId}>
      {stats.map((stat) => (
        <div key={stat.label} className="min-w-0 space-y-1 text-center">
          <p className={cn("truncate", STAT_LABEL_CLASS)}>{stat.label}</p>
          <p className={cn("whitespace-nowrap text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>{stat.value}</p>
        </div>
      ))}
    </div>
  )
}
