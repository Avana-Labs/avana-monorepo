"use client"

import { cn } from "@/lib/utils"
import { ChevronDown } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { CHART_RANGE_OPTIONS, type ChartRangeOption } from "./types"

type ChartRangeSelectorProps = {
  activeRange: ChartRangeOption
  onRangeChange: (range: ChartRangeOption) => void
  className?: string
  /** Ranges to render. Defaults to all; pass a subset to hide ranges without real data. */
  ranges?: readonly ChartRangeOption[]
  /**
   * C19: beside a chart's metric tabs a phone has no room for six range pills on the same row, so under `sm` the
   * ranges collapse into one pill ("1M") that opens the phone's own picker, and the two controls share one row.
   */
  compactOnPhone?: boolean
}

function formatRangeLabel(range: ChartRangeOption): string {
  return range
}

export function ChartRangeSelector({
  activeRange,
  onRangeChange,
  className,
  ranges = CHART_RANGE_OPTIONS,
  compactOnPhone = false,
}: ChartRangeSelectorProps) {
  const { t } = useTranslation()
  const tabs = (
    <div
      role="tablist"
      aria-label={t("Time range")}
      className={cn(
        "inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5",
        compactOnPhone && "max-sm:hidden",
        className,
      )}
    >
      {ranges.map((range) => {
        const active = activeRange === range
        return (
          <button
            key={range}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => onRangeChange(range)}
            className={cn(
              "tap-area-y relative flex h-6 min-w-[26px] flex-none items-center justify-center rounded-full px-1.5 text-[12px] font-semibold tabular-nums transition-[color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:text-[10.5px]",
              active ? "bg-muted text-foreground" : "text-foreground/75 hover:text-foreground",
            )}
          >
            {formatRangeLabel(range)}
          </button>
        )
      })}
    </div>
  )
  if (!compactOnPhone) return tabs
  return (
    <>
      {/* The pill is drawn at the tabs' size; the native select over it is 16px and invisible, so iOS opens its picker
          without zooming the page, and it reaches 44px tall for a thumb. */}
      <label
        className={cn(
          "relative inline-flex h-[30px] flex-none items-center gap-1 rounded-full border border-border bg-background pl-3 pr-2 text-[12px] font-semibold tabular-nums text-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-400/70 sm:hidden",
          className,
        )}
      >
        <span aria-hidden>{formatRangeLabel(activeRange)}</span>
        <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
        <select
          aria-label={t("Time range")}
          value={activeRange}
          onChange={(event) => onRangeChange(event.target.value as ChartRangeOption)}
          className="absolute inset-x-0 -inset-y-[7px] cursor-pointer appearance-none text-[16px] opacity-0"
        >
          {ranges.map((range) => (
            <option key={range} value={range}>
              {formatRangeLabel(range)}
            </option>
          ))}
        </select>
      </label>
      {tabs}
    </>
  )
}
