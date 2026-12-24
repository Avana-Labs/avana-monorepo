"use client"

import type { ReactNode } from "react"
import { TokenBubble } from "@/app/borrow/components/atoms"
import type { BorrowAssetVisual } from "@/app/lib/data/borrow-domain"
import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { LIST_ROW_ICON } from "@/app/lib/ui/list-row"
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
      {/* UX28 (Josue, 5 Dec): a quiet note in the caption's grey. */}
      {note ? <span className="text-right text-[13px] text-muted-foreground">{note}</span> : null}
    </div>
  )
}

/** A money figure inside a note's sentence, held left to right in Arabic: "€136,283.26" read "136,283.26€". */
export function noteFigure(figure: string): string {
  return getActiveLocale().startsWith("ar") ? `\u2066${figure}\u2069` : figure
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

/** A pool's two icons stacked corner to corner in one 32px square, as Activity's rows draw them. */
export function StackedPairIcon({ visuals }: { visuals: readonly [BorrowAssetVisual, BorrowAssetVisual] }) {
  return (
    <span className={cn("relative shrink-0", LIST_ROW_ICON.icon)} aria-hidden>
      <TokenBubble visual={visuals[0]} size="lg" className={cn("absolute left-0 top-0", LIST_ROW_ICON.pairIcon)} />
      <TokenBubble visual={visuals[1]} size="lg" className={cn("absolute bottom-0 right-0", LIST_ROW_ICON.pairIcon)} />
    </span>
  )
}

/**
 * A stat in the row of four under a tab ("Total supplied", "Net APY"...). The value fits its quarter of the row
 * whole at any balance and currency (FitFigure).
 */
export function TabStat({
  label,
  value,
  tone,
  caption,
}: {
  label: string
  value: ReactNode
  tone?: "positive" | "negative" | "default"
  /** A quiet line under the value: what part of it the list below does not show. */
  caption?: string
}) {
  return (
    <div className={TAB_STAT_CLASS}>
      <div className={STAT_LABEL_CLASS}>{label}</div>
      <div className={TAB_STAT_VALUE_CLASS}>
        {typeof value === "string" ? (
          <FitFigure
            value={value}
            className={cn(tone === "positive" && "text-success", tone === "negative" && "text-danger")}
          />
        ) : (
          // A live figure (interest counting up) draws itself.
          <span className={cn("block truncate", tone === "positive" && "text-success", tone === "negative" && "text-danger")}>
            {value}
          </span>
        )}
      </div>
      {caption ? (
        <div className="mt-0.5 truncate text-[12px] leading-4 text-muted-foreground" data-testid="tab-stat-caption">
          {caption}
        </div>
      ) : null}
    </div>
  )
}

/** The row of four figures under a tab: two columns on a phone, four in a line from `sm`. */
export const TAB_STATS_GRID_CLASS = "grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-0"

// A column with the value at its foot: a label on two lines never drops its value below its neighbours'.
const TAB_STAT_CLASS = "flex min-w-0 flex-col border-border px-0 py-1 sm:border-l sm:px-5 sm:first:border-l-0 sm:first:pl-0"
const TAB_STAT_VALUE_CLASS = "mt-auto min-w-0 pt-1 font-data text-[20px] text-foreground"

/** A tab stat before its value is known: the same cell and label, a bar on the value's line. */
export function TabStatLoading({ label }: { label: string }) {
  return (
    <div className={TAB_STAT_CLASS}>
      <div className={STAT_LABEL_CLASS}>{label}</div>
      <div className={TAB_STAT_VALUE_CLASS}>
        <Skeleton className="inline-block h-[1em] w-24 rounded-xs align-middle" />
      </div>
    </div>
  )
}
