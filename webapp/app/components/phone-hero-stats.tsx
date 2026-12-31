"use client"

import type { ReactNode } from "react"
import { STAT_CARD_CLASS, STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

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
          {/* A centred label may use half the gap on each side ("Чистая стоимость" is 2px wider than its column). */}
          <p className={cn("-mx-1.5 truncate", STAT_LABEL_CLASS)}>{stat.label}</p>
          <p className={cn("whitespace-nowrap text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>{stat.value}</p>
        </div>
      ))}
    </div>
  )
}
