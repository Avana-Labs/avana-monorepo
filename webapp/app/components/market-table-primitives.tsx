"use client"

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { ArrowUpRightLong } from "@/app/components/icons"
import { TableHeaderHint } from "@/app/components/table-header-hint"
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
import { cn } from "@/lib/utils"

export function DesktopTableSurface({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-hidden rounded-radius-xl bg-transparent", className)}>{children}</div>
}

/** Sortable column header (the Loop table's): a plain label button in the header strip's sentence case that never wraps; the active column turns foreground and shows a small arrow for its direction. */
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
        <span className="line-clamp-2 min-w-0 break-words text-start leading-tight">{label}</span>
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
 * A figure column's header that once read "primary · secondary" on phones, the second figure under the first. Phones
 * now show every figure column in a table that slides, so it is the column's own header everywhere.
 */
export function PhoneFigureHeader({ primary }: { primary: ReactNode; secondary?: ReactNode }) {
  return <>{primary}</>
}

export type PhoneFigureOption<K extends string> = { id: K; label: string }

/**
 * A column header that once held, on phones, the menu picking which figure the one phone figure column showed. Phones
 * now show every figure column (the table slides under its locked name), so it is the column's own header: `desktop`.
 */
export function PhoneFigureMenu<K extends string>({
  desktop,
}: {
  options: readonly PhoneFigureOption<K>[]
  value: K
  onChange: (value: K) => void
  desktop?: ReactNode
}) {
  return desktop !== undefined ? <>{desktop}</> : null
}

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

export function PhoneFigureColumnCell({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <td className={cn(PHONE_FIGURE_BODY, className)} data-testid="phone-figure-value">
      {/* A cell that lays itself out from the left (a token amount's `justify-start` row) ends at the right here. */}
      <div className="flex min-w-0 justify-end [&>div]:justify-end">{children}</div>
    </td>
  )
}

/** A figure cell that once showed a phone's picked figure; phones now show each column's own, so it is `desktop`. */
export function PhoneFigureCell({ desktop }: { phone?: ReactNode; desktop: ReactNode }) {
  return <>{desktop}</>
}

/** The second figure under a fitted table's phone figure: a 12px muted line on phones only (`TABLE_PHONE_SUBLINE`). `className` adds to it (Portfolio 2 cuts a long line with `truncate`). */
export function PhoneSubline({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(TABLE_PHONE_SUBLINE, className)}>{children}</div>
}

/**
 * A data table in its own sliding box. From lg it fits its box whole; below lg a row wider than the box slides inside
 * it under its locked first column (`tableStickyCell`), with no arrows (a touch, a trackpad or the keyboard slides it),
 * and the page itself never scrolls sideways.
 */
export function ScrollableTable({
  layout,
  children,
  className,
}: {
  layout: TableColumnLayout
  children: ReactNode
  className?: string
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const [scrollable, setScrollable] = useState(false)

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const measure = () => setScrollable(scroller.scrollWidth - scroller.clientWidth > 1)
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    // The observer's first report, made once the browser has laid the table out, measures it: reading the widths here laid the whole page out on the spot each time a table mounted.
    if (!observer) measure()
    observer?.observe(scroller)
    // The table can change width while the scroller doesn't (fonts, columns settling): re-measure then too.
    if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild)
    return () => observer?.disconnect()
  }, [])

  const fit = layout.fit

  return (
    // overflow-hidden: without it a phone's layout viewport widens to the table's scroll width (the whole page then scrolls sideways) even though the inner scroller clips it.
    <div className="relative overflow-hidden">
      <div
        ref={scrollerRef}
        // Focusable only while it slides, so a keyboard can slide it with the arrow keys.
        tabIndex={scrollable ? 0 : undefined}
        className="slide-fade-edge overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* Phones drop the desktop min width: the per-kind px columns set the scroll width there. A fitted table
            takes each breakpoint's own min width instead. */}
        <table
          className={cn(TABLE_FIXED, TABLE_BASE, fit ? TABLE_FIT_MIN_WIDTH_CLASS : "max-md:!min-w-0", className)}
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
    </div>
  )
}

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
  // opacity while the primary chip morphs to the brand fill. Kept as designed.
  return (
    <div
      className={cn(
        "flex gap-1.5 opacity-60 transition-opacity duration-200 ease-out group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100",
        align === "start" ? "justify-start" : "justify-end",
        className,
      )}
    >
      {children}
    </div>
  )
}

/** Replaces the round chevron chip, which looked like a control rather than a pointer to the detail page the whole row already opens. */
export const ROW_OPEN_ARROW_CLASS =
  "inline-flex size-9 items-center justify-center rounded-full text-muted-foreground/60 transition-colors duration-200 ease-out hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background group-hover:text-foreground group-focus-within:text-foreground"

/** Rendered well above the 14px table-icon default: hugeicons draws the diagonal inside the middle ~13 units of its 24-unit box, so the glyph has to be sized up before the shaft reads as long rather than stubby. */
export function RowOpenArrowIcon({ className }: { className?: string }) {
  return <ArrowUpRightLong className={cn("!size-[26px]", className)} strokeWidth={1.5} aria-hidden />
}
