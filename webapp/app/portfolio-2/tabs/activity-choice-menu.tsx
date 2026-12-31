"use client"

import { useState, type ReactNode } from "react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { DrawnCheck, MenuChevron } from "@/app/components/motion/drawn-check"
import { PILL_BASE, PILL_OPEN } from "@/app/lib/ui/market-filter-pill"
import { MENU_SURFACE } from "@/app/lib/ui/menu-surface"
import { cn } from "@/lib/utils"

export type ActivityChoice<T extends string> = { id: T; label: string }

/** One pill that picks one choice from a short list: the Activity tab's type and time filters. */
export function ActivityChoiceMenu<T extends string>({
  icon,
  label,
  value,
  choices,
  onChange,
}: {
  icon: ReactNode
  /** The pill's name for screen readers ("Type", "Time"); the pill shows the chosen choice. */
  label: string
  value: T
  choices: readonly ActivityChoice<T>[]
  onChange: (next: T) => void
}) {
  const [open, setOpen] = useState(false)
  const chosen = choices.find((choice) => choice.id === value) ?? choices[0]
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label={`${label}: ${chosen.label}`}
        className={cn(
          PILL_BASE,
          "gap-1.5 px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring",
          open && PILL_OPEN,
        )}
      >
        <span aria-hidden className="inline-flex text-foreground/70 dark:text-white/70">
          {icon}
        </span>
        <span className="whitespace-nowrap">{chosen.label}</span>
        <MenuChevron className="-me-0.5 text-foreground/60 dark:text-white/60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className={cn(MENU_SURFACE, "min-w-[180px] p-1.5")}>
        {choices.map((choice) => (
          <DropdownMenuItem
            key={choice.id}
            onSelect={() => onChange(choice.id)}
            className="justify-between gap-6 rounded-lg px-2.5 py-2 text-[13px] text-foreground"
          >
            <span className="whitespace-nowrap">{choice.label}</span>
            <DrawnCheck drawn={choice.id === value} className="size-3.5 text-brand" />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
