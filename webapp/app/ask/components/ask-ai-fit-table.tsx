"use client"

import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { ChevronDown } from "@/app/components/icons"
import { PickerMenu } from "@/app/components/picker-menu"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { TABLE_HEADER_ROW } from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"

/** The least room a row's name keeps before the table drops to one figure: its icon and a few letters. */
export const ASK_AI_NAME_MIN_PX = 128
/** The most room the full table keeps for a name before it drops to one figure: a pair with its icons, whole. */
export const ASK_AI_NAME_MAX_PX = 240

/**
 * The width the widest row name needs whole: its cell as drawn plus what its one-line text is cut by. A token or pair
 * name keeps its letters ("cbETH", "ETH / USDT"), so the table drops to one figure before it cuts one (QA 24 Dec: "cb…",
 * "ETH / US…").
 */
export function widestName(table: HTMLTableElement, column: number): number {
  let widest = 0
  for (const row of Array.from(table.tBodies[0]?.rows ?? [])) {
    const cell = row.cells[column]
    if (!cell) continue
    let cut = 0
    for (const text of Array.from(cell.querySelectorAll<HTMLElement>(".truncate"))) cut = Math.max(cut, text.scrollWidth - text.clientWidth)
    widest = Math.max(widest, cell.getBoundingClientRect().width + cut)
  }
  return Math.ceil(widest)
}

export type AskAIFitTableRow = {
  id: string
  /** The first column: the row's name, cut to one line with an ellipsis. */
  name: ReactNode
  /** The name in the one-figure table, when it must carry a figure the menu leaves out (`oneFigureHidden`). */
  oneFigureName?: ReactNode
  /** One cell per figure column, in the order of `columns.slice(1)`. */
  figures: ReactNode[]
  className?: string
  testId?: string
}

/**
 * An Ask AI card's table, sized by the card rather than the screen (A4, 22 Dec: a 641 px table in a 360 px chat column
 * at 1024, its Value column behind a sideways scroll). It shows every column while they fit beside a name of at least
 * `ASK_AI_NAME_MIN_PX`; when they don't, it shows the name and one figure, picked from the header's menu, as the app's
 * phone tables do (C41). Names never wrap, figures never break, and the table never scrolls sideways.
 */
export function AskAIFitTable({
  columns,
  rows,
  contentKey,
  defaultFigure = 0,
  numbered = false,
  oneFigureHidden,
  variant = "card",
  rightFigures,
  className,
}: {
  /** Header labels: the name column first, then one per figure. */
  columns: string[]
  rows: AskAIFitTableRow[]
  /** Changes whenever a cell's text changes, so the fit is measured again. */
  contentKey: string
  /** The figure (an index into `columns.slice(1)`) the one-figure table starts on. */
  defaultFigure?: number
  /** A `#` column before the name, in the full table only. */
  numbered?: boolean
  /** Figures (indices into `columns.slice(1)`) the one-figure menu leaves out because the rows' names carry them. */
  oneFigureHidden?: number[]
  /** "prose": a table written in an answer, as the Claude app shows one: no box, a plain header row, thin lines. */
  variant?: "card" | "prose"
  /** Figures (indices into `columns.slice(1)`) set right, as numbers are. */
  rightFigures?: number[]
  className?: string
}) {
  const prose = variant === "prose"
  const right = (index: number) => rightFigures?.includes(index) ?? false
  const { t } = useTranslation()
  const boxRef = useRef<HTMLDivElement | null>(null)
  const tableRef = useRef<HTMLTableElement | null>(null)
  const nameRef = useRef<HTMLTableCellElement | null>(null)
  // Header labels are the card's English names ("Asset", "Deposit APY"): shown in the viewer's language.
  const figureLabels = columns.slice(1).map((label) => t(label))
  const [width, setWidth] = useState(0)
  // The box width the full table needs, measured from the full table itself for this content.
  const [fit, setFit] = useState<{ key: string; needPx: number } | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  const needPx = fit?.key === contentKey ? fit.needPx : null
  const oneFigure = figureLabels.length > 1 && needPx != null && width > 0 && width < needPx
  const figure = Math.min(figureLabels.length - 1, Math.max(0, picked ?? defaultFigure))

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    setWidth(box.clientWidth)
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => setWidth(box.clientWidth))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  // Measure only the full table: its figures keep their natural width and the name takes what is left, so the room
  // the figures need is the table's width less the name's.
  useLayoutEffect(() => {
    if (oneFigure || width === 0) return
    const table = tableRef.current
    const name = nameRef.current
    if (!table || !name) return
    // A long name (a sentence in a written table) is still cut past ASK_AI_NAME_MAX_PX rather than hide every figure.
    const nameNeeds = Math.min(ASK_AI_NAME_MAX_PX, Math.max(ASK_AI_NAME_MIN_PX, widestName(table, name.cellIndex)))
    const next = table.scrollWidth - name.getBoundingClientRect().width + nameNeeds
    setFit((current) => (current?.key === contentKey && Math.abs(current.needPx - next) < 1 ? current : { key: contentKey, needPx: next }))
  }, [oneFigure, width, contentKey])

  const options = figureLabels
    .map((label, index) => ({ id: String(index), label }))
    .filter((option) => !oneFigureHidden?.includes(Number(option.id)))
  return (
    <div ref={boxRef} className={cn(prose ? "overflow-hidden" : "overflow-hidden rounded-xl border border-border/50", className)} data-testid="ask-ai-fit-table" data-one-figure={oneFigure ? "" : undefined}>
      <table ref={tableRef} className="w-full border-separate border-spacing-0 text-left text-sm">
        <thead>
          <tr
            className={
              prose
                ? "text-left text-[14px] [&>th]:whitespace-nowrap [&>th]:border-b [&>th]:border-border [&>th]:pb-2 [&>th]:pt-1 [&>th]:font-semibold [&>th]:text-foreground [&>th:first-child]:pl-0"
                : TABLE_HEADER_ROW
            }
          >
            {numbered && !oneFigure ? (
              <th scope="col" className="w-0 pl-3 pr-1">
                #
              </th>
            ) : null}
            <th ref={nameRef} scope="col" className="w-full max-w-0 truncate px-3">
              {columns[0] ? t(columns[0]) : null}
            </th>
            {oneFigure ? (
              // The header gives way to the names: a long label is cut before a pair is.
              <th scope="col" className="pl-1 pr-3 text-right">
                <span className="inline-flex min-w-0 max-w-[6.5rem] justify-end">
                  <PickerMenu
                    options={options}
                    value={String(figure)}
                    onChange={(id) => setPicked(Number(id))}
                    label={t("Figure shown")}
                    testId="ask-ai-figure-menu"
                    align="end"
                    triggerClassName="tap-area-y relative min-w-0 max-w-full gap-1 rounded-sm text-right text-inherit [--tap-min:32px]"
                    trigger={
                      <>
                        <span className="truncate">{figureLabels[figure]}</span>
                        <ChevronDown aria-hidden className="size-3 shrink-0" />
                      </>
                    }
                  />
                </span>
              </th>
            ) : (
              figureLabels.map((label, index) => (
                <th key={label} scope="col" className={cn("px-3", right(index) && "text-right", prose && "last:pr-0")}>
                  {label}
                </th>
              ))
            )}
          </tr>
        </thead>
        <tbody>
          {/* The first row's top line goes in a written table (its header's rule is there): `first:[&>td]` read as each
              row's first cell, so no line ran under the first column (24 Dec QA). */}
          {rows.map((row, rowIndex) => (
            <tr
              key={row.id}
              className={cn(
                "[&>td]:border-t [&>td]:border-border/50",
                prose && "[&>td:first-child]:pl-0 [&>td:last-child]:pr-0 [&>td]:align-top [&>td]:py-3 [&:first-child>td]:border-t-0",
                row.className,
              )}
              data-testid={row.testId}
            >
              {numbered && !oneFigure ? <td className="w-0 py-2.5 pl-3 pr-1 tabular-nums text-muted-foreground">{rowIndex + 1}</td> : null}
              <td className="w-full max-w-0 px-3 py-2.5 text-foreground">{oneFigure ? (row.oneFigureName ?? row.name) : row.name}</td>
              {(oneFigure ? [figure] : row.figures.map((_, index) => index)).map((index) => (
                <td
                  key={`${row.id}-${index}`}
                  className={cn("whitespace-nowrap px-3 py-2.5 tabular-nums text-foreground", (oneFigure || right(index)) && "text-right", oneFigure && "pl-1")}
                >
                  {row.figures[index]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
