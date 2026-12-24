"use client"

import { type RefObject, useLayoutEffect } from "react"

/**
 * Even gaps between a desktop table's columns (F17). Equal column widths still leave uneven gaps, as one column's
 * figures ("25.00K USDC") fill it while the next ("4.80%") leaves a hole. So each column is measured at its widest
 * content (header included), and the room left in the row is shared out equally: every column, the pair column
 * included, ends the same distance before the next one starts. The # and the row's action columns keep their widths.
 */
export type EvenGapRole = "fixed" | "identity" | "figure"

export interface EvenGapColumn {
  role: EvenGapRole
  /** A fixed column's current width; any other column's widest content, its cell padding included. */
  width: number
}

/** The widths that give every gap the same size, or null when the row is too narrow for the pair column's floor. */
export function evenGapWidths(columns: readonly EvenGapColumn[], total: number, identityFloor: number): number[] | null {
  const shares = columns.filter((column) => column.role !== "fixed").length
  if (shares === 0) return null
  const used = columns.reduce((sum, column) => sum + column.width, 0)
  const spare = total - used
  if (spare >= 0) {
    const gap = spare / shares
    return columns.map((column) => (column.role === "fixed" ? column.width : column.width + gap))
  }
  // Too narrow for every figure whole and the pair name whole: the figures stay whole, the pair name truncates.
  const identityWidth = columns.reduce(
    (rest, column) => (column.role === "identity" ? rest : rest - column.width),
    total,
  )
  const identities = columns.filter((column) => column.role === "identity").length
  if (identities !== 1 || identityWidth < identityFloor) return null
  return columns.map((column) => (column.role === "identity" ? identityWidth : column.width))
}

/** Desktop only: phones show one figure per row (`fittedTableLayout`). */
const DESKTOP_MIN_PX = 1024
const IDENTITY_FLOOR_PX = 180

function isShown(element: Element): boolean {
  return getComputedStyle(element).display !== "none"
}

/**
 * Measures the table's columns and gives them even gaps from lg; below lg it leaves the layout's own widths. `roleOf`
 * names each `<col>`'s role by its index in the colgroup. Re-measures when the table resizes or its rows change.
 */
export function useEvenColumnGaps(
  tableRef: RefObject<HTMLTableElement | null>,
  roleOf: (index: number, count: number) => EvenGapRole,
  /** Re-run when these change: a table that mounts later (after an empty state) or gains a column. */
  deps: readonly unknown[] = [],
): void {
  useLayoutEffect(() => {
    const table = tableRef.current
    if (!table) return
    const cols = Array.from(table.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col"))
    const original = cols.map((col) => col.style.cssText)
    let applied: number[] | null = null
    let frame = 0

    const restore = () => {
      if (!applied) return
      cols.forEach((col, index) => {
        col.style.cssText = original[index] ?? ""
      })
      applied = null
    }

    const measure = () => {
      frame = 0
      if (window.innerWidth < DESKTOP_MIN_PX) {
        restore()
        return
      }
      const shown = cols.map((col, index) => ({ col, index })).filter(({ col }) => isShown(col))
      const headerRow = table.tHead?.rows[0]
      if (!headerRow || shown.length === 0) return
      const headerCells = Array.from(headerRow.cells).filter(isShown)
      if (headerCells.length !== shown.length || headerCells.some((cell) => cell.colSpan > 1)) return

      const fixedWidths = headerCells.map((cell) => cell.getBoundingClientRect().width)
      const total = table.getBoundingClientRect().width
      // A table with no width yet (a hidden tab, a page still laying out) has nothing to share: keep its own widths
      // until the resize observer sees it shown; sharing 0px set every column to 0.
      if (!(total > 0)) {
        restore()
        return
      }

      // Each column at its widest content: lay the table out by content for one synchronous pass, then put it back.
      // Important: a fitted table sizes its lg columns and min width with `!important` classes (TABLE_FIT_COL_CLASS).
      const tableStyle = table.style.cssText
      const colStyles = cols.map((col) => col.style.cssText)
      cols.forEach((col) => col.style.setProperty("width", "auto", "important"))
      table.style.setProperty("table-layout", "auto", "important")
      table.style.setProperty("width", "max-content", "important")
      table.style.setProperty("min-width", "0", "important")
      const contentWidths = headerCells.map((cell) => cell.getBoundingClientRect().width)
      table.style.cssText = tableStyle
      cols.forEach((col, index) => {
        col.style.cssText = colStyles[index] ?? ""
      })

      const columns = shown.map(({ index }, position) => {
        const role = roleOf(index, cols.length)
        return { role, width: role === "fixed" ? fixedWidths[position] : contentWidths[position] }
      })
      const widths = evenGapWidths(columns, total, IDENTITY_FLOOR_PX)
      if (!widths) {
        restore()
        return
      }
      const rounded = widths.map((width) => Math.floor(width))
      if (applied && applied.length === rounded.length && applied.every((width, i) => Math.abs(width - rounded[i]) <= 1)) {
        return
      }
      shown.forEach(({ col }, position) => {
        col.style.setProperty("width", `${rounded[position]}px`, "important")
      })
      applied = rounded
    }

    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }

    measure()
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule)
    resize?.observe(table.parentElement ?? table)
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(schedule)
    mutations?.observe(table, { childList: true, subtree: true, characterData: true })
    window.addEventListener("resize", schedule)
    void document.fonts?.ready.then(schedule)

    return () => {
      if (frame) cancelAnimationFrame(frame)
      resize?.disconnect()
      mutations?.disconnect()
      window.removeEventListener("resize", schedule)
      restore()
    }
  }, [tableRef, roleOf, ...deps])
}
