"use client"

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { ArrowUpRightLong, ChevronDown, ChevronLeft, ChevronRight } from "@/app/components/icons"
import { PickerMenu } from "@/app/components/picker-menu"
import { TableHeaderHint } from "@/app/components/table-header-hint"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  TABLE_BASE,
  TABLE_COLUMN_PHONE_CLASS,
  TABLE_FIT_COL_CLASS,
  TABLE_FIT_MIN_WIDTH_CLASS,
  TABLE_FIXED,
  TABLE_PHONE_SUBLINE,
  PHONE_FIGURE_BODY,
  PHONE_FIGURE_HEADER,
  type TableColumnLayout,
  type TableSortDirection,
} from "@/app/lib/ui/table-row-hover"
import { EVEN_GAP_GROUP_ATTR, type EvenGapRole, useEvenColumnGaps } from "@/app/lib/ui/even-column-gaps"
import { cn } from "@/lib/utils"

export function DesktopTableSurface({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-hidden rounded-radius-xl bg-transparent", className)}>{children}</div>
}

/**
 * Sortable column header (the Loop table's): a plain label button in the header strip's sentence
 * case that never wraps; the active column turns foreground and shows a small arrow for its
 * direction. Pair the `<th>` with `aria-sort={tableAriaSort(active, direction)}`. `hint`
 * explains the column on hover. `truncate` lets the label end in an ellipsis when its box is too
 * narrow (a phone header's second label) instead of running past it.
 */
export function SortHeaderButton({
  label,
  active,
  direction,
  onClick,
  hint,
  truncate = false,
  wrap = false,
}: {
  label: ReactNode
  active: boolean
  direction: TableSortDirection
  onClick: () => void
  hint?: string
  truncate?: boolean
  /** Let a long label (a translation) break onto a second line instead of an ellipsis; the column keeps its width. */
  wrap?: boolean
}) {
  const fit = truncate || wrap
  const button = (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        // A 32px touch area (not 44): a taller one would reach into the first row, which opens a market.
        "tap-area-y relative inline-flex items-center gap-1 whitespace-nowrap transition-colors [--tap-min:32px] hover:text-foreground",
        active && "text-foreground",
        fit && "min-w-0 max-w-full",
        wrap && "whitespace-normal",
      )}
    >
      {wrap ? (
        <span className="line-clamp-2 min-w-0 break-words leading-tight">{label}</span>
      ) : truncate ? (
        <span className="min-w-0 truncate">{label}</span>
      ) : (
        label
      )}
      {active ? (
        <span aria-hidden className={cn("text-[11px]", fit && "shrink-0")}>
          {direction === "asc" ? "↑" : "↓"}
        </span>
      ) : null}
    </button>
  )
  return hint ? (
    <TableHeaderHint hint={hint} className={fit ? "min-w-0 max-w-full" : undefined}>
      {button}
    </TableHeaderHint>
  ) : (
    button
  )
}

/**
 * Header of a fitted table's phone figure column (`fittedTableLayout`): its own sort button from sm, and on phones
 * "Primary · Secondary", right-aligned, the second label naming the figure's sub-line (`PhoneSubline`), as the Loop
 * table's "Collateral · CF" names its sub-line. Pass the two columns' sort buttons; give `secondary` `truncate`, so a
 * long translation ends in an ellipsis rather than running into the Asset label.
 */
export function PhoneFigureHeader({ primary, secondary }: { primary: ReactNode; secondary: ReactNode }) {
  return (
    <>
      <span className="max-sm:hidden">{primary}</span>
      <span className="flex min-w-0 items-center justify-end gap-1 sm:hidden" data-phone-header="">
        <span className="flex min-w-0 shrink-[0.05]">{primary}</span>
        <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
          ·
        </span>
        <span className="flex min-w-0">{secondary}</span>
      </span>
    </>
  )
}

/** One figure a phone table's switchable column can show. */
export type PhoneFigureOption<K extends string> = { id: K; label: string }

/**
 * A phone table's switchable figure (C41/C42, Josue 7 Dec 2026): on a phone each list keeps `#`, the asset and one
 * figure, and the figure's header is a small menu (the app's dropdown, C47) that switches the figure for every row at once.
 * From sm the table's own header shows instead (`desktop`). Labels are passed translated.
 */
export function PhoneFigureMenu<K extends string>({
  options,
  value,
  onChange,
  desktop,
}: {
  options: readonly PhoneFigureOption<K>[]
  value: K
  onChange: (value: K) => void
  /** The header shown from sm; omitted in a phone-only column (`PhoneFigureColumnHeader`). */
  desktop?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <>
      {desktop !== undefined ? <span className="max-sm:hidden">{desktop}</span> : null}
      <span className="inline-flex min-w-0 max-w-full justify-end sm:hidden">
        <PickerMenu
          options={options}
          value={value}
          onChange={onChange}
          label={t("Figure shown")}
          testId="phone-figure-menu"
          // A 32px touch area like the sort headers beside it (drawn 18px tall).
          triggerClassName="tap-area-y relative min-w-0 max-w-full gap-1 rounded-sm text-right text-inherit [--tap-min:32px]"
          trigger={
            <>
              <span className="truncate">{options.find((option) => option.id === value)?.label}</span>
              <ChevronDown aria-hidden className="size-3 shrink-0" />
            </>
          }
        />
      </span>
    </>
  )
}

/**
 * The header of a detail or Portfolio table's phone figure column (C49, Josue 7 Dec 2026): phones only, the figure
 * menu right-aligned at the strip's end. Put it right after the name's header; `PhoneFigureColumnCell` fills the rows.
 */
export function PhoneFigureColumnHeader<K extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: readonly PhoneFigureOption<K>[]
  value: K
  onChange: (value: K) => void
  className?: string
}) {
  return (
    <th className={cn(PHONE_FIGURE_HEADER, className)}>
      <PhoneFigureMenu options={options} value={value} onChange={onChange} />
    </th>
  )
}

/** A row's cell in a phone figure column (C49): phones only, the figure the header's menu picked, right-aligned. */
export function PhoneFigureColumnCell({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <td className={cn(PHONE_FIGURE_BODY, className)} data-testid="phone-figure-value">
      {/* A cell that lays itself out from the left (a token amount's `justify-start` row) ends at the right here. */}
      <div className="flex min-w-0 justify-end [&>div]:justify-end">{children}</div>
    </td>
  )
}

/** A row's cell in a phone table's switchable column: the picked figure on a phone, the table's own value from sm. */
export function PhoneFigureCell({ phone, desktop }: { phone: ReactNode; desktop: ReactNode }) {
  return (
    <>
      <div className="sm:hidden" data-testid="phone-figure-value">
        {phone}
      </div>
      <div className="max-sm:hidden">{desktop}</div>
    </>
  )
}

/**
 * The second figure under a fitted table's phone figure: a 12px muted line on phones only (`TABLE_PHONE_SUBLINE`).
 * `className` adds to it (Portfolio 2 cuts a long line with `truncate`).
 */
export function PhoneSubline({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(TABLE_PHONE_SUBLINE, className)}>{children}</div>
}

const TABLE_SCROLL_ARROW_CLASS =
  "inline-flex size-6 items-center justify-center rounded-full text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-30 dark:text-white"

/**
 * Shared desktop table shell: a `table-fixed` table sized by `tableColumnLayout`. It fills its
 * container above `layout.minWidth`; below that the columns scroll horizontally under the
 * pinned identity column (`tableStickyCell`), and prev/next arrows appear in the header strip.
 *
 * A `fittedTableLayout` (it sets `layout.fit`) drops columns below xl instead: each width shows
 * only the columns that fit whole, and phones the identity column and one figure, so the table
 * does not scroll and no arrows show. Its cells hide with the layout's `cell` / `header` classes.
 */
export function ScrollableTable({
  layout,
  children,
  className,
  gapGroup,
}: {
  layout: TableColumnLayout
  children: ReactNode
  className?: string
  /** Stacked tables of one list (Earn's asset groups) sharing one set of column positions (`useEvenColumnGaps`). */
  gapGroup?: string
}) {
  const { t } = useTranslation()
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const tableRef = useRef<HTMLTableElement | null>(null)
  const kinds = layout.kinds
  const roleOf = useCallback((index: number) => evenGapRole(kinds[index]), [kinds])
  useEvenColumnGaps(tableRef, roleOf, [], gapGroup)
  const [scrollState, setScrollState] = useState({ canPrev: false, canNext: false })

  const measure = useCallback(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const maxScroll = scroller.scrollWidth - scroller.clientWidth
    const next = { canPrev: scroller.scrollLeft > 1, canNext: scroller.scrollLeft < maxScroll - 1 }
    setScrollState((current) => (current.canPrev === next.canPrev && current.canNext === next.canNext ? current : next))
  }, [])

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    measure()
    scroller.addEventListener("scroll", measure, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(scroller)
    // The table can change width while the scroller doesn't (fonts, columns settling): re-measure then too,
    // so stale scroll arrows never sit on a table that fits.
    if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild)
    return () => {
      scroller.removeEventListener("scroll", measure)
      observer?.disconnect()
    }
  }, [measure])

  const scrollByPage = (direction: 1 | -1) => {
    const scroller = scrollerRef.current
    if (!scroller) return
    // Page by the scrolled region (the viewport minus the pinned identity column).
    const pinned = scroller.querySelector<HTMLElement>("thead th.sticky")
    const step = Math.max(120, scroller.clientWidth - (pinned?.offsetWidth ?? 0) - 48)
    scroller.scrollBy({ left: direction * step, behavior: "smooth" })
  }

  const overflowing = scrollState.canPrev || scrollState.canNext
  const fit = layout.fit

  return (
    // overflow-hidden: without it a phone's layout viewport widens to the table's scroll width
    // (the whole page then scrolls sideways) even though the inner scroller clips it.
    <div className="relative overflow-hidden">
      <div
        ref={scrollerRef}
        tabIndex={overflowing ? 0 : undefined}
        // Phones: the data columns snap to the pinned identity column's edge (its phone width is 204px, see
        // TABLE_COLUMN_PHONE_CLASS), so a swipe always rests on whole columns instead of a figure cut in half.
        // A fitted table does not scroll on phones, so it has no snapping.
        className={
          fit
            ? "overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            : "overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:snap-x max-md:snap-mandatory max-md:scroll-pl-[204px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        }
      >
        {/* Phones drop the desktop min width: the per-kind px columns set the scroll width there. A fitted table
            takes each breakpoint's own min width instead (none on phones). */}
        <table
          ref={tableRef}
          {...(gapGroup ? { [EVEN_GAP_GROUP_ATTR]: gapGroup } : {})}
          className={cn(
            TABLE_FIXED,
            TABLE_BASE,
            fit ? TABLE_FIT_MIN_WIDTH_CLASS : "max-md:!min-w-0 max-md:[&_thead_th:not(.sticky)]:snap-start",
            className,
          )}
          style={fit ? ({ minWidth: layout.minWidth, ...fit.tableVars } as CSSProperties) : { minWidth: layout.minWidth }}
        >
          <colgroup>
            {layout.widths.map((width, index) =>
              fit ? (
                <col
                  key={index}
                  style={{ width, ...fit.columnVars[index] } as CSSProperties}
                  className={cn(TABLE_FIT_COL_CLASS, fit.columnClasses[index])}
                />
              ) : (
                <col key={index} style={{ width }} className={TABLE_COLUMN_PHONE_CLASS[layout.kinds[index]]} />
              ),
            )}
          </colgroup>
          {children}
        </table>
      </div>
      {scrollState.canNext ? (
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-0 right-0 top-[34px] z-[2] w-12 bg-gradient-to-l from-background to-transparent"
        />
      ) : null}
      {overflowing ? (
        <div className="absolute right-0 top-0 z-[3] flex h-[34px] items-center gap-1 rounded-r-lg bg-table-header pl-1 pr-3 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-10 before:bg-gradient-to-l before:from-table-header before:to-transparent">
          <button
            type="button"
            aria-label={t("Scroll table left")}
            disabled={!scrollState.canPrev}
            onClick={() => scrollByPage(-1)}
            className={TABLE_SCROLL_ARROW_CLASS}
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            aria-label={t("Scroll table right")}
            disabled={!scrollState.canNext}
            onClick={() => scrollByPage(1)}
            className={TABLE_SCROLL_ARROW_CLASS}
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** A column's part in `useEvenColumnGaps`: the # and the row's buttons keep their widths, the pair column and figures share the gaps. */
export function evenGapRole(kind: TableColumnLayout["kinds"][number] | undefined): EvenGapRole {
  if (!kind) return "figure"
  if (kind.startsWith("index") || kind.startsWith("action") || kind === "arrow") return "fixed"
  if (kind.startsWith("identity")) return "identity"
  return "figure"
}

/** Unlabelled header over a row-action column; the header strip (`TABLE_HEADER_ROW`) styles it. */
export function SilentActionHeader({ className }: { className?: string }) {
  return <th className={cn("px-4", className)} />
}

export function HoverActionGroup({
  children,
  className,
  align = "end",
}: {
  children: ReactNode
  className?: string
  align?: "start" | "end"
}) {
  // Always visible on desktop, but faded at rest (both chips share the muted
  // fill) so the row stays calm; hovering (or keyboard focus) fades them to full
  // opacity while the primary chip morphs to the brand fill. Kept as designed (Josue, 23 Dec: revert the T13 change).
  return (
    <div
      className={cn(
        // Touch screens have no hover, so the pills stay at full strength there.
        "flex gap-1.5 opacity-60 transition-opacity duration-200 ease-out group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100",
        align === "start" ? "justify-start" : "justify-end",
        className,
      )}
    >
      {children}
    </div>
  )
}

/**
 * Shared classes for the bare "open this row" affordance at the end of a desktop
 * table row: a long diagonal arrow that rests muted and sharpens to full
 * contrast on row hover or keyboard focus (same read as the borrow detail
 * tables). Replaces the round chevron chip, which looked like a control rather
 * than a pointer to the detail page the whole row already opens.
 */
export const ROW_OPEN_ARROW_CLASS =
  "inline-flex size-9 items-center justify-center rounded-full text-muted-foreground/60 transition-colors duration-200 ease-out hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background group-hover:text-foreground group-focus-within:text-foreground"

/**
 * The arrow itself. Rendered well above the 14px table-icon default: hugeicons
 * draws the diagonal inside the middle ~13 units of its 24-unit box, so the
 * glyph has to be sized up before the shaft reads as long rather than stubby.
 */
export function RowOpenArrowIcon({ className }: { className?: string }) {
  return <ArrowUpRightLong className={cn("!size-[26px]", className)} strokeWidth={1.5} aria-hidden />
}
