"use client"

import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"
import { pct } from "@/lib/range"
import { paper } from "@/lib/surfaces"

export function QuotaBanner({
  used,
  limit,
  unit,
  resetsIn,
  upgradeLabel,
  onUpgrade,
  leftLabel,
  resetsLabel,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children" | "used" | "limit" | "unit" | "resetsIn" | "upgradeLabel" | "onUpgrade"> & {
  used: number
  limit: number
  unit: string
  /** The count line as the caller words it (translated, singular or plural); "{left} {unit} left" without it. */
  leftLabel?: (left: number) => string
  resetsIn: string
  /** The reset line as the caller words it (translated); "Resets at {resetsIn}" without it. */
  resetsLabel?: string
  upgradeLabel: string
  onUpgrade?: () => void
}) {
  const left = Math.max(0, limit - used)
  const ratio = limit === 0 ? 0 : used / limit
  const tight = ratio >= 0.9

  return (
    <div
      data-slot="quota-banner"
      className={cn(paper, "flex w-full max-w-sm flex-col gap-2 rounded-xl px-3 py-2.5", className)}

      {...props}
    >
      {/* One figure: how many are left. The bar shows the share used. */}
      <span
        className={cn("text-[13px] font-medium leading-5 tabular-nums", tight && "text-amber-700 dark:text-amber-400")}
      >
        {leftLabel ? leftLabel(left) : `${left} ${unit} left`}
      </span>

      <span className="bg-foreground/[0.06] h-1 w-full overflow-hidden rounded-full">
        <span
          className={cn(
            "block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none",
            tight ? "bg-amber-500" : "bg-foreground/40",
          )}
          style={{ width: `${pct(used, limit)}%` }}
        />
      </span>

      {/* Wraps in a narrow sidebar (260px) so the button never runs past the card's edge. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="text-[12px] leading-4 text-muted-foreground tabular-nums">{resetsLabel ?? `Resets at ${resetsIn}`}</span>
        <button
          type="button"
          onClick={onUpgrade}
          className="ms-auto flex h-7 items-center rounded-full border border-border/70 px-2.5 text-[12px] font-medium leading-4 text-foreground transition-colors hover:bg-muted"
        >
          {upgradeLabel}
        </button>
      </div>
    </div>
  )
}
