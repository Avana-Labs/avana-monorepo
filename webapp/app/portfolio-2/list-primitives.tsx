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
 * A section heading over a list, with its quiet note on the same line. Section titles are 16px medium (P28), under the
 * balance and over the tabs' 14px, so nothing competes with the balance.
 */
export function ListHeading({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h3 className="text-[16px] font-medium text-foreground">{title}</h3>
      {note ? <span className="text-right text-[13px] text-muted-foreground">{note}</span> : null}
    </div>
  )
}

/**
 * One row: icon, title over subtitle, figure over its caption, then an optional action. The tables' compact scale
 * (P28): 13px over 12px in a 48px row. On phones (M10) the title and subtitle may each take two lines rather than
 * cut off ("WBTC/WET…"), and the action moves under the figure to give them the room; from md the row is one line.
 */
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
  const hasFigure = figure != null || caption != null
  return (
    // Phones: a three-column grid; the icon and the text span both rows, the figure takes the first row of the last
    // column and the action the second. From md: one flex line, the action in a column of its own.
    <div
      className={cn(
        "grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-1.5 md:flex md:gap-3 md:px-[18px]",
        className,
      )}
    >
      <div className="row-span-2 shrink-0">{icon}</div>
      <div className="row-span-2 min-w-0 md:flex-1">
        <div className={cn(ROW_TEXT_CLASS, "text-[13px] leading-[18px] text-foreground")}>{title}</div>
        {subtitle ? (
          <div className={cn(ROW_TEXT_CLASS, "mt-0.5 text-[12px] leading-4 text-muted-foreground")}>{subtitle}</div>
        ) : null}
      </div>
      {hasFigure ? (
        <div className={cn("shrink-0 text-right md:self-auto", action ? "self-end" : "row-span-2")}>
          {figure != null ? <div className="font-data text-[13px] leading-[18px] text-foreground">{figure}</div> : null}
          {caption != null ? <div className="mt-0.5 text-[12px] leading-4 text-muted-foreground">{caption}</div> : null}
        </div>
      ) : null}
      {/* At least the width of the usual one-word actions so they line up; a longer label keeps to one line. */}
      {action ? (
        <div
          className={cn(
            "min-w-[64px] shrink-0 whitespace-nowrap text-right md:self-auto",
            hasFigure ? "self-start" : "row-span-2",
          )}
        >
          {action}
        </div>
      ) : null}
    </div>
  )
}

/** A row's title or subtitle: up to two lines on phones, one cut line from md. */
const ROW_TEXT_CLASS = "max-md:line-clamp-2 max-md:break-words md:truncate"

/** The plain blue text action a list row ends with ("Withdraw", "Deposit", "Open"). */
export function RowLinkAction({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-[13px] text-brand hover:underline">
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
/** Stat labels are 12px muted (P28). */
const TAB_STAT_LABEL_CLASS = "text-[12px] text-muted-foreground"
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
