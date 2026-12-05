"use client"

import type { ReactNode } from "react"
import { TokenBubble } from "@/app/borrow/components/atoms"
import type { BorrowAssetVisual } from "@/app/lib/data/borrow-domain"
import { statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { ASSET_ICON_CLASS, SECTION_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/**
 * A section heading over a list, with its quiet note on the same line. Section titles are 16px medium (P28), under the
 * balance and over the tabs' 14px, so nothing competes with the balance.
 */
export function ListHeading({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h3 className={SECTION_TITLE_CLASS}>{title}</h3>
      {/* UX28 (Josue, 5 Dec): the note in For you's "Show more" colour and size. */}
      {note ? <span className="text-right text-[13px] text-brand">{note}</span> : null}
    </div>
  )
}

/** A pool's two token icons: the shared asset cell's 32px overlapped pair (DS1). */
export function PairIcon({ visuals }: { visuals: readonly [BorrowAssetVisual, BorrowAssetVisual] }) {
  return (
    <span className="flex shrink-0 items-center" aria-hidden>
      <AssetPairIcons
        first={<TokenBubble visual={visuals[0]} size="lg" className={ASSET_ICON_CLASS} />}
        second={<TokenBubble visual={visuals[1]} size="lg" className={ASSET_ICON_CLASS} />}
      />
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
      <div className={STAT_LABEL_CLASS}>{label}</div>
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
const TAB_STAT_VALUE_CLASS = "mt-1 truncate font-data text-foreground"

/** A tab stat before its value is known: the same cell and label, a bar on the value's line. */
export function TabStatLoading({ label }: { label: string }) {
  return (
    <div className={TAB_STAT_CLASS}>
      <div className={STAT_LABEL_CLASS}>{label}</div>
      <div className={cn(TAB_STAT_VALUE_CLASS, statValueSizeClass(""))}>
        <Skeleton className="inline-block h-[1em] w-24 rounded-xs align-middle" />
      </div>
    </div>
  )
}

/** The rounded outline button used for real actions (Borrow more, Repay, Loop more...). */
export const PILL_BUTTON_CLASS =
  "inline-flex h-8 items-center justify-center rounded-full border border-border bg-background px-3.5 text-[13px] text-foreground transition-colors hover:bg-muted"
