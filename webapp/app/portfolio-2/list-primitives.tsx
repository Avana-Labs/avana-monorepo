"use client"

import type { ReactNode } from "react"
import { TokenBubble } from "@/app/borrow/components/atoms"
import type { BorrowAssetVisual } from "@/app/lib/data/borrow-domain"
import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { isRtlLocale } from "@/app/lib/i18n/language-html-lang"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { LIST_ROW_ICON } from "@/app/lib/ui/list-row"
import { ASSET_ICON_CLASS, PORTFOLIO_SECTION_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export function ListHeading({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      {/* The page has one h1 above it, so a section title is an h2. */}
      <h2 className={cn(PORTFOLIO_SECTION_TITLE_CLASS, "leading-[1.35]")}>{title}</h2>
      {/* A quiet note in the caption's grey. */}
      {note ? <span className="text-end text-[13px] text-muted-foreground">{note}</span> : null}
    </div>
  )
}

export function noteFigure(figure: string): string {
  return isRtlLocale(getActiveLocale()) ? `\u2066${figure}\u2069` : figure
}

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

export function StackedPairIcon({ visuals }: { visuals: readonly [BorrowAssetVisual, BorrowAssetVisual] }) {
  return (
    <span className={cn("relative shrink-0", LIST_ROW_ICON.icon)} aria-hidden>
      <TokenBubble visual={visuals[0]} size="lg" className={cn("absolute start-0 top-0", LIST_ROW_ICON.pairIcon)} />
      <TokenBubble visual={visuals[1]} size="lg" className={cn("absolute bottom-0 end-0", LIST_ROW_ICON.pairIcon)} />
    </span>
  )
}

export function TabStat({
  label,
  value,
  tone,
  caption,
}: {
  label: string
  value: ReactNode
  tone?: "positive" | "negative" | "default"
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

export const TAB_STATS_GRID_CLASS = "grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-0"

// A column with the value at its foot: a label on two lines never drops its value below its neighbours'.
const TAB_STAT_CLASS = "flex min-w-0 flex-col border-border px-0 py-1 sm:border-s sm:px-5 sm:first:border-s-0 sm:first:ps-0"
const TAB_STAT_VALUE_CLASS = "mt-auto min-w-0 pt-1 font-data text-[20px] text-foreground"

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
