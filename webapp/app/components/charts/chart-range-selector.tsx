"use client"

import { cn } from "@/lib/utils"
import { ChevronDown } from "@/app/components/icons"
import { PickerMenu } from "@/app/components/picker-menu"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { CHART_RANGE_OPTIONS, type ChartRangeOption } from "./types"

type ChartRangeSelectorProps = {
  activeRange: ChartRangeOption
  onRangeChange: (range: ChartRangeOption) => void
  className?: string
  /** Ranges to render. Defaults to all; pass a subset to hide ranges without real data. */
  ranges?: readonly ChartRangeOption[]
  /**
   * C19: beside a chart's metric tabs a narrow row has no room for six range pills, so while the row
   * (CHART_CONTROLS_ROW_CLASS, a container) is under 480px the ranges collapse into one pill ("1M") that opens a menu,
   * and the two controls share one row.
   */
  compactOnPhone?: boolean
  /** The one pill and its menu at every width (Portfolio's chart, whose pill sits over the plot's top right corner). */
  menu?: boolean
}

/**
 * A range chip in the viewer's language ("1J", "1S", "1M", "3M", "1A", "Tout" in French). Each key is written out so
 * the key-parity test sees it and holds all 13 languages to it.
 */
function formatRangeLabel(range: ChartRangeOption, t: (key: string) => string): string {
  switch (range) {
    case "1D":
      return t("1D")
    case "1W":
      return t("1W")
    case "1M":
      return t("1M")
    case "3M":
      return t("3M")
    case "1Y":
      return t("1Y")
    case "All":
      return t("All")
  }
}

export function ChartRangeSelector({
  activeRange,
  onRangeChange,
  className,
  ranges = CHART_RANGE_OPTIONS,
  compactOnPhone = false,
  menu = false,
}: ChartRangeSelectorProps) {
  const { t } = useTranslation()
  const tabs = (
    <div
      role="tablist"
      aria-label={t("Time range")}
      className={cn(
        "inline-flex w-fit items-center gap-0.5 rounded-full border border-border bg-background p-0.5",
        compactOnPhone && "[@container(max-width:479.9px)]:hidden",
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
            {formatRangeLabel(range, t)}
          </button>
        )
      })}
    </div>
  )
  if (!compactOnPhone && !menu) return tabs
  return (
    <>
      {/* The pill at the tabs' size opens the app's own dropdown (C47: the native picker did not match the UI). */}
      <span className={cn("inline-flex flex-none", !menu && "[@container(min-width:480px)]:hidden", className)}>
        <PickerMenu
          options={ranges.map((range) => ({ id: range, label: formatRangeLabel(range, t) }))}
          value={activeRange}
          onChange={onRangeChange}
          label={t("Time range")}
          testId="chart-range-menu"
          triggerClassName="h-[30px] gap-1 rounded-full border border-border bg-background pl-3 pr-2 text-[12px] font-semibold tabular-nums text-foreground focus-visible:ring-sky-400/70"
          trigger={
            <>
              <span>{formatRangeLabel(activeRange, t)}</span>
              <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
            </>
          }
        />
      </span>
      {menu ? null : tabs}
    </>
  )
}
