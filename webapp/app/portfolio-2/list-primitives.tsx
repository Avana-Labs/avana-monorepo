"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { TokenBubble } from "@/app/borrow/components/atoms"
import type { BorrowAssetVisual } from "@/app/lib/data/borrow-domain"
import { statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** A bordered list of rows (deposits, loops, markets), as the redesigned Portfolio draws them. */
export function ListSurface({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-radius-lg border border-border bg-background", className)}>
      <div className="divide-y divide-border dark:divide-white/6">{children}</div>
    </div>
  )
}

/**
 * A section heading over a list, with its quiet note on the same line. The heading keeps the current Portfolio's
 * section size (18px, 20px from md up) so both pages read alike.
 */
export function ListHeading({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h3 className="text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">{title}</h3>
      {note ? <span className="text-right text-[13px] text-muted-foreground">{note}</span> : null}
    </div>
  )
}

/** One row: icon, title over subtitle, figure over its caption, then an optional action. */
export function ListRow({
  icon,
  title,
  subtitle,
  figure,
  caption,
  action,
  className,
}: {
  icon: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  figure?: ReactNode
  caption?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex items-center gap-3.5 px-4 py-3.5 md:px-[18px]", className)}>
      <div className="shrink-0">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] text-foreground">{title}</div>
        {subtitle ? <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{subtitle}</div> : null}
      </div>
      {figure != null || caption != null ? (
        <div className="shrink-0 text-right">
          {figure != null ? <div className="font-data text-[15px] text-foreground">{figure}</div> : null}
          {caption != null ? <div className="mt-0.5 text-[13px] text-muted-foreground">{caption}</div> : null}
        </div>
      ) : null}
      {/* At least the width of the usual one-word actions so they line up; a longer label keeps to one line. */}
      {action ? <div className="min-w-[64px] shrink-0 whitespace-nowrap text-right">{action}</div> : null}
    </div>
  )
}

/** The plain blue text action a list row ends with ("Withdraw", "Deposit", "Open"). */
export function RowLinkAction({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-[14px] text-brand hover:underline">
      {label}
    </Link>
  )
}

/** A pool's two token icons overlapping, 44px wide so pool rows and token rows keep one icon column. */
export function PairIcon({ visuals }: { visuals: readonly [BorrowAssetVisual, BorrowAssetVisual] }) {
  return (
    <span className="flex w-11 shrink-0 items-center" aria-hidden>
      <TokenBubble visual={visuals[0]} size="md" />
      <TokenBubble visual={visuals[1]} size="md" className="-ml-3" />
    </span>
  )
}

/**
 * A stat in the row of four under a tab ("Total supplied", "Net APY"...). A long value steps down a size, as the
 * current Portfolio's stats do, so it stays on one line in its quarter of the row.
 */
export function TabStat({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: "positive" | "negative" | "default"
}) {
  return (
    <div className={TAB_STAT_CLASS}>
      <div className={TAB_STAT_LABEL_CLASS}>{label}</div>
      <div
        className={cn(
          TAB_STAT_VALUE_CLASS,
          statValueSizeClass(value),
          tone === "positive" && "text-success",
          tone === "negative" && "text-danger",
        )}
        title={value}
      >
        {value}
      </div>
    </div>
  )
}

/** The row of four figures under a tab: two columns on a phone, four in a line from `sm`. */
export const TAB_STATS_GRID_CLASS = "grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-0"

const TAB_STAT_CLASS = "min-w-0 border-border px-0 py-1 sm:border-l sm:px-5 sm:first:border-l-0 sm:first:pl-0"
const TAB_STAT_LABEL_CLASS = "text-[13px] text-muted-foreground"
const TAB_STAT_VALUE_CLASS = "mt-1 truncate font-data text-foreground"

/** A tab stat before its value is known: the same cell and label, a bar on the value's line. */
export function TabStatLoading({ label }: { label: string }) {
  return (
    <div className={TAB_STAT_CLASS}>
      <div className={TAB_STAT_LABEL_CLASS}>{label}</div>
      <div className={cn(TAB_STAT_VALUE_CLASS, statValueSizeClass(""))}>
        <Skeleton className="inline-block h-[1em] w-24 rounded-xs align-middle" />
      </div>
    </div>
  )
}

/** The rounded outline button used for real actions (Borrow more, Repay, Loop more...). */
export const PILL_BUTTON_CLASS =
  "inline-flex h-8 items-center justify-center rounded-full border border-border bg-background px-3.5 text-[13px] text-foreground transition-colors hover:bg-muted"
